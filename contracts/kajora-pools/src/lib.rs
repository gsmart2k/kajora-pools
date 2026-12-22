#![no_std]
//! # Kajora Pools
//!
//! Strangers split one bulk purchase and nobody has to hold the money.
//!
//! Buyers lock a stablecoin for their shares. If the pool does not fill in time
//! everyone can take their money back. Once it fills, the seller is paid
//! position by position, as each buyer hands over a secret pickup code at the
//! moment of collection. One no-show can never block the other payouts.
//!
//! There is no admin, no fee and no upgrade path. Payouts are never made in a
//! loop, so one account that cannot receive funds cannot freeze a pool.

mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, token::TokenClient, Address, Bytes, BytesN, Env, Vec};

pub use types::*;

/// Upper bound on shares, which also bounds the member list.
pub const MAX_SHARES: u32 = 50;
/// Longest title, in bytes.
pub const MAX_TITLE: u32 = 80;
/// Every time window must be between one minute and thirty days.
pub const MIN_WINDOW: u64 = 60;
pub const MAX_WINDOW: u64 = 30 * 24 * 60 * 60;
/// Basis points in a whole.
pub const BPS: u32 = 10_000;

#[contract]
pub struct KajoraPools;

#[contractimpl]
impl KajoraPools {
    /// Fixes the one token this deployment settles in (for example USDC).
    /// Pools cannot choose their own token, so nobody can open a pool
    /// denominated in a worthless lookalike.
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::NextId, &0u32);
    }

    // ------------------------------------------------------------ open & join

    /// Opens a pool. The creator may be the seller or just a buyer who wants
    /// company; opening a pool does not commit the creator to a share.
    pub fn open(env: Env, creator: Address, terms: Terms) -> Result<u32, Error> {
        creator.require_auth();
        validate(&env, &terms)?;

        let store = env.storage().instance();
        let id: u32 = store.get(&DataKey::NextId).unwrap_or(0);
        store.set(&DataKey::NextId, &id.checked_add(1).ok_or(Error::Overflow)?);

        PoolOpened {
            pool_id: id,
            creator: creator.clone(),
            seller: terms.seller.clone(),
        }
        .publish(&env);
        save_pool(
            &env,
            id,
            &Pool {
                creator,
                terms,
                sold: 0,
                filled_at: None,
                ready_at: None,
                cancelled: false,
            },
        );
        save_members(&env, id, &Vec::new(&env));
        Ok(id)
    }

    /// Locks payment for `shares`. `code_hash` is the SHA-256 of a random
    /// 32-byte secret that only the buyer holds. The secret must be full
    /// length: a short PIN could be guessed offline from its public hash.
    pub fn join(
        env: Env,
        pool_id: u32,
        buyer: Address,
        shares: u32,
        code_hash: BytesN<32>,
    ) -> Result<(), Error> {
        buyer.require_auth();
        let mut pool = load_pool(&env, pool_id)?;
        if phase(&env, &pool) != Phase::Open {
            return Err(Error::WrongPhase);
        }
        if buyer == pool.terms.seller || buyer == pool.terms.arbiter {
            return Err(Error::ConflictOfInterest);
        }
        if shares == 0 || shares > pool.terms.shares - pool.sold {
            return Err(Error::BadShares);
        }
        let key = DataKey::Position(pool_id, buyer.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyJoined);
        }

        let amount = pool
            .terms
            .price
            .checked_mul(i128::from(shares))
            .ok_or(Error::Overflow)?;
        save_position(
            &env,
            pool_id,
            &buyer,
            &Position {
                shares,
                amount,
                code_hash,
                state: PositionState::Locked,
            },
        );
        let mut members = load_members(&env, pool_id);
        members.push_back(buyer.clone());
        save_members(&env, pool_id, &members);

        pool.sold += shares;
        let filled = pool.sold == pool.terms.shares;
        if filled {
            pool.filled_at = Some(env.ledger().timestamp());
        }
        save_pool(&env, pool_id, &pool);

        token(&env).transfer(&buyer, env.current_contract_address(), &amount);
        Joined {
            pool_id,
            buyer,
            shares,
            amount,
        }
        .publish(&env);
        if filled {
            Filled { pool_id }.publish(&env);
        }
        Ok(())
    }

    /// Changes your mind before the pool fills: full refund, seat reopened.
    pub fn leave(env: Env, pool_id: u32, buyer: Address) -> Result<(), Error> {
        buyer.require_auth();
        let mut pool = load_pool(&env, pool_id)?;
        if phase(&env, &pool) != Phase::Open {
            return Err(Error::WrongPhase);
        }
        let position = load_position(&env, pool_id, &buyer)?;

        env.storage()
            .persistent()
            .remove(&DataKey::Position(pool_id, buyer.clone()));
        let mut members = load_members(&env, pool_id);
        if let Some(i) = members.first_index_of(&buyer) {
            members.remove(i);
        }
        save_members(&env, pool_id, &members);
        pool.sold -= position.shares;
        save_pool(&env, pool_id, &pool);

        pay(&env, &buyer, position.amount);
        Left { pool_id, buyer }.publish(&env);
        Ok(())
    }

    // --------------------------------------------------------------- handover

    /// Seller declares the goods are ready, which starts the pickup window.
    pub fn mark_ready(env: Env, pool_id: u32) -> Result<(), Error> {
        let mut pool = load_pool(&env, pool_id)?;
        pool.terms.seller.require_auth();
        if phase(&env, &pool) != Phase::Filled {
            return Err(Error::WrongPhase);
        }
        pool.ready_at = Some(env.ledger().timestamp());
        save_pool(&env, pool_id, &pool);
        Ready { pool_id }.publish(&env);
        Ok(())
    }

    /// Read-only check that a code is genuine. The seller's app calls this
    /// before the goods change hands.
    pub fn check_code(
        env: Env,
        pool_id: u32,
        buyer: Address,
        code: BytesN<32>,
    ) -> Result<bool, Error> {
        Ok(hash(&env, &code) == load_position(&env, pool_id, &buyer)?.code_hash)
    }

    /// Pays the seller for one buyer's shares in exchange for that buyer's
    /// pickup code. Anyone may submit it, since the money can only go to the
    /// seller. A code also settles an open dispute: handing it over is consent.
    pub fn redeem(env: Env, pool_id: u32, buyer: Address, code: BytesN<32>) -> Result<(), Error> {
        let pool = load_pool(&env, pool_id)?;
        let mut position = load_position(&env, pool_id, &buyer)?;
        if !position.is_unsettled() {
            return Err(Error::AlreadySettled);
        }
        match phase(&env, &pool) {
            Phase::Filled | Phase::Ready | Phase::Closing => {}
            _ => return Err(Error::WrongPhase),
        }
        if hash(&env, &code) != position.code_hash {
            return Err(Error::WrongCode);
        }
        position.state = PositionState::Paid;
        save_position(&env, pool_id, &buyer, &position);
        pay(&env, &pool.terms.seller, position.amount);
        settled(&env, pool_id, buyer, 0, position.amount);
        Ok(())
    }

    // ------------------------------------------------- timeouts and disputes

    /// Returns a buyer's money when the deal did not happen: the pool never
    /// filled, was cancelled, the seller missed the ready deadline, or a
    /// dispute was left undecided. Anyone may trigger it; it pays the buyer.
    pub fn refund(env: Env, pool_id: u32, buyer: Address) -> Result<(), Error> {
        let pool = load_pool(&env, pool_id)?;
        let mut position = load_position(&env, pool_id, &buyer)?;
        if !position.is_unsettled() {
            return Err(Error::AlreadySettled);
        }
        let due = match phase(&env, &pool) {
            Phase::Failed | Phase::Cancelled | Phase::Defaulted => true,
            Phase::Closing => {
                position.state == PositionState::Disputed && ruling_expired(&env, &pool)
            }
            _ => false,
        };
        if !due {
            return Err(Error::WrongPhase);
        }
        position.state = PositionState::Refunded;
        save_position(&env, pool_id, &buyer, &position);
        pay(&env, &buyer, position.amount);
        settled(&env, pool_id, buyer, position.amount, 0);
        Ok(())
    }

    /// Pays the seller for a buyer who neither collected nor disputed before
    /// the pickup window closed. Anyone may trigger it; it pays the seller.
    pub fn claim_no_show(env: Env, pool_id: u32, buyer: Address) -> Result<(), Error> {
        let pool = load_pool(&env, pool_id)?;
        let mut position = load_position(&env, pool_id, &buyer)?;
        match position.state {
            PositionState::Locked => {}
            PositionState::Disputed => return Err(Error::InDispute),
            _ => return Err(Error::AlreadySettled),
        }
        if phase(&env, &pool) != Phase::Closing {
            return Err(Error::WrongPhase);
        }
        position.state = PositionState::Paid;
        save_position(&env, pool_id, &buyer, &position);
        pay(&env, &pool.terms.seller, position.amount);
        settled(&env, pool_id, buyer, 0, position.amount);
        Ok(())
    }

    /// Buyer freezes their own shares during the pickup window, for example
    /// because the goods are missing or not as described.
    pub fn dispute(env: Env, pool_id: u32, buyer: Address) -> Result<(), Error> {
        buyer.require_auth();
        let pool = load_pool(&env, pool_id)?;
        let mut position = load_position(&env, pool_id, &buyer)?;
        match position.state {
            PositionState::Locked => {}
            PositionState::Disputed => return Err(Error::InDispute),
            _ => return Err(Error::AlreadySettled),
        }
        if phase(&env, &pool) != Phase::Ready {
            return Err(Error::WrongPhase);
        }
        position.state = PositionState::Disputed;
        save_position(&env, pool_id, &buyer, &position);
        Disputed { pool_id, buyer }.publish(&env);
        Ok(())
    }

    /// The pool's arbiter splits one disputed position. `buyer_bps` is the
    /// buyer's part in basis points; the seller gets the rest.
    pub fn resolve(env: Env, pool_id: u32, buyer: Address, buyer_bps: u32) -> Result<(), Error> {
        let pool = load_pool(&env, pool_id)?;
        pool.terms.arbiter.require_auth();
        if buyer_bps > BPS {
            return Err(Error::BadSplit);
        }
        let mut position = load_position(&env, pool_id, &buyer)?;
        if position.state != PositionState::Disputed {
            return Err(Error::NotDisputed);
        }
        match phase(&env, &pool) {
            Phase::Ready => {}
            Phase::Closing if !ruling_expired(&env, &pool) => {}
            _ => return Err(Error::WrongPhase),
        }
        let to_buyer = position
            .amount
            .checked_mul(i128::from(buyer_bps))
            .ok_or(Error::Overflow)?
            / i128::from(BPS);
        let to_seller = position.amount - to_buyer;
        position.state = PositionState::Resolved;
        save_position(&env, pool_id, &buyer, &position);
        pay(&env, &buyer, to_buyer);
        pay(&env, &pool.terms.seller, to_seller);
        settled(&env, pool_id, buyer, to_buyer, to_seller);
        Ok(())
    }

    /// Calls the deal off and makes every unsettled position refundable.
    /// The creator may do this only while the pool is still open. The seller
    /// may do it at any point, because it only ever gives up their own claim.
    pub fn cancel(env: Env, pool_id: u32, caller: Address) -> Result<(), Error> {
        caller.require_auth();
        let mut pool = load_pool(&env, pool_id)?;
        let phase = phase(&env, &pool);
        let allowed = if caller == pool.terms.seller {
            matches!(
                phase,
                Phase::Open | Phase::Filled | Phase::Ready | Phase::Closing
            )
        } else if caller == pool.creator {
            phase == Phase::Open
        } else {
            return Err(Error::NotAllowed);
        };
        if !allowed {
            return Err(Error::WrongPhase);
        }
        pool.cancelled = true;
        save_pool(&env, pool_id, &pool);
        Cancelled { pool_id, caller }.publish(&env);
        Ok(())
    }

    // ------------------------------------------------------------------ views

    pub fn token(env: Env) -> Address {
        token(&env).address
    }

    /// Number of pools ever opened. Ids run from 0 to this minus one.
    pub fn pool_count(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::NextId).unwrap_or(0)
    }

    pub fn pool(env: Env, pool_id: u32) -> Result<PoolView, Error> {
        let pool = load_pool(&env, pool_id)?;
        Ok(PoolView {
            phase: phase(&env, &pool),
            members: load_members(&env, pool_id),
            pool,
        })
    }

    pub fn position(env: Env, pool_id: u32, buyer: Address) -> Result<Position, Error> {
        load_position(&env, pool_id, &buyer)
    }
}

// ------------------------------------------------------------------- rules

fn validate(env: &Env, t: &Terms) -> Result<(), Error> {
    if t.title.is_empty() || t.title.len() > MAX_TITLE {
        return Err(Error::BadTitle);
    }
    if t.shares < 2 || t.shares > MAX_SHARES {
        return Err(Error::BadShares);
    }
    // Leaves room for the basis-point multiplication in `resolve`.
    let max_price = i128::MAX / i128::from(BPS) / i128::from(MAX_SHARES);
    if t.price <= 0 || t.price > max_price {
        return Err(Error::BadPrice);
    }
    if t.seller == t.arbiter {
        return Err(Error::ConflictOfInterest);
    }
    let fund_window = t.fund_by.saturating_sub(env.ledger().timestamp());
    for window in [fund_window, t.ready_secs, t.pickup_secs, t.ruling_secs] {
        if !(MIN_WINDOW..=MAX_WINDOW).contains(&window) {
            return Err(Error::BadWindow);
        }
    }
    Ok(())
}

/// The phase is always derived from stored facts plus the clock, so no
/// transaction is needed for a deadline to take effect. Deadlines are
/// inclusive: an action is still in time at the exact second.
fn phase(env: &Env, pool: &Pool) -> Phase {
    let now = env.ledger().timestamp();
    let t = &pool.terms;
    if pool.cancelled {
        return Phase::Cancelled;
    }
    match (pool.filled_at, pool.ready_at) {
        (None, _) if now <= t.fund_by => Phase::Open,
        (None, _) => Phase::Failed,
        (Some(filled), None) if now <= filled + t.ready_secs => Phase::Filled,
        (Some(_), None) => Phase::Defaulted,
        (Some(_), Some(ready)) if now <= ready + t.pickup_secs => Phase::Ready,
        (Some(_), Some(_)) => Phase::Closing,
    }
}

/// True once the arbiter has run out of time.
fn ruling_expired(env: &Env, pool: &Pool) -> bool {
    pool.ready_at.is_some_and(|ready| {
        env.ledger().timestamp() > ready + pool.terms.pickup_secs + pool.terms.ruling_secs
    })
}

fn hash(env: &Env, code: &BytesN<32>) -> BytesN<32> {
    env.crypto().sha256(&Bytes::from(code.clone())).to_bytes()
}

// ------------------------------------------------------------------- money

fn token(env: &Env) -> TokenClient<'_> {
    // Set once in the constructor, so it is always present.
    let address: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    TokenClient::new(env, &address)
}

fn pay(env: &Env, to: &Address, amount: i128) {
    if amount > 0 {
        token(env).transfer(&env.current_contract_address(), to, &amount);
    }
}

fn settled(env: &Env, pool_id: u32, buyer: Address, to_buyer: i128, to_seller: i128) {
    Settled {
        pool_id,
        buyer,
        to_buyer,
        to_seller,
    }
    .publish(env);
}

// ----------------------------------------------------------------- storage

// Entries keep the network's default lifetime. Prepaying for longer would charge
// every buyer rent, and nothing is lost without it: persistent entries are
// archived rather than deleted, and the next call that needs one restores it.

fn save_pool(env: &Env, id: u32, pool: &Pool) {
    env.storage().persistent().set(&DataKey::Pool(id), pool);
}

fn load_pool(env: &Env, id: u32) -> Result<Pool, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Pool(id))
        .ok_or(Error::NoSuchPool)
}

fn save_members(env: &Env, id: u32, members: &Vec<Address>) {
    env.storage()
        .persistent()
        .set(&DataKey::Members(id), members);
}

fn load_members(env: &Env, id: u32) -> Vec<Address> {
    env.storage()
        .persistent()
        .get(&DataKey::Members(id))
        .unwrap_or_else(|| Vec::new(env))
}

fn save_position(env: &Env, id: u32, buyer: &Address, position: &Position) {
    env.storage()
        .persistent()
        .set(&DataKey::Position(id, buyer.clone()), position);
}

fn load_position(env: &Env, id: u32, buyer: &Address) -> Result<Position, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Position(id, buyer.clone()))
        .ok_or(Error::NotAMember)
}
