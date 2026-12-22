extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::StellarAssetClient,
    String,
};
use std::vec::Vec as StdVec;

const DAY: u64 = 86_400;
const START: u64 = 1_798_000_000;
/// 25 USDC at 7 decimals.
const PRICE: i128 = 250_000_000;
const WALLET: i128 = 100_000_000_000;

struct World {
    env: Env,
    app: KajoraPoolsClient<'static>,
    usdc: TokenClient<'static>,
    seller: Address,
    arbiter: Address,
    creator: Address,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START);
        let issuer = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(issuer).address();
        let id = env.register(KajoraPools, (asset.clone(),));
        World {
            app: KajoraPoolsClient::new(&env, &id),
            usdc: TokenClient::new(&env, &asset),
            seller: Address::generate(&env),
            arbiter: Address::generate(&env),
            creator: Address::generate(&env),
            env,
        }
    }

    fn terms(&self, shares: u32) -> Terms {
        Terms {
            title: String::from_str(&self.env, "Half a cow, Mile 12 market"),
            seller: self.seller.clone(),
            arbiter: self.arbiter.clone(),
            price: PRICE,
            shares,
            fund_by: START + 3 * DAY,
            ready_secs: 2 * DAY,
            pickup_secs: DAY,
            ruling_secs: 3 * DAY,
        }
    }

    fn open(&self, shares: u32) -> u32 {
        self.app.open(&self.creator, &self.terms(shares))
    }

    fn buyer(&self) -> Address {
        let who = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.usdc.address).mint(&who, &WALLET);
        who
    }

    fn code(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    fn join(&self, pool: u32, shares: u32, n: u8) -> Address {
        let who = self.buyer();
        self.app
            .join(&pool, &who, &shares, &hash(&self.env, &self.code(n)));
        who
    }

    /// A pool with `n` buyers of one share each; buyer i holds code i.
    fn filled(&self, n: u32) -> (u32, StdVec<Address>) {
        let pool = self.open(n);
        let buyers = (0..n).map(|i| self.join(pool, 1, i as u8)).collect();
        (pool, buyers)
    }

    fn ready(&self, n: u32) -> (u32, StdVec<Address>) {
        let (pool, buyers) = self.filled(n);
        self.app.mark_ready(&pool);
        (pool, buyers)
    }

    fn pass(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
    }

    fn held(&self) -> i128 {
        self.usdc.balance(&self.app.address)
    }

    fn phase(&self, pool: u32) -> Phase {
        self.app.pool(&pool).phase
    }
}

macro_rules! fails {
    ($call:expr, $err:expr) => {
        assert_eq!($call.err().expect("call should fail"), Ok($err))
    };
}

// ------------------------------------------------------------- happy path

#[test]
fn seller_is_paid_share_by_share_as_codes_are_redeemed() {
    let w = World::new();
    let pool = w.open(4);
    assert_eq!(w.phase(pool), Phase::Open);
    let ada = w.join(pool, 2, 1);
    let bola = w.join(pool, 1, 2);
    assert_eq!(w.phase(pool), Phase::Open);
    let chidi = w.join(pool, 1, 3);
    assert_eq!(w.phase(pool), Phase::Filled);
    assert_eq!(w.held(), 4 * PRICE);

    w.app.mark_ready(&pool);
    assert_eq!(w.phase(pool), Phase::Ready);

    w.app.redeem(&pool, &ada, &w.code(1));
    assert_eq!(w.usdc.balance(&w.seller), 2 * PRICE);
    w.app.redeem(&pool, &bola, &w.code(2));
    assert_eq!(w.usdc.balance(&w.seller), 3 * PRICE);

    // Chidi never shows up. The others were not held back by it.
    w.pass(DAY + 1);
    w.app.claim_no_show(&pool, &chidi);
    assert_eq!(w.usdc.balance(&w.seller), 4 * PRICE);
    assert_eq!(w.held(), 0);
}

#[test]
fn seller_can_hand_over_early_without_marking_ready() {
    let w = World::new();
    let (pool, b) = w.filled(2);
    w.app.redeem(&pool, &b[0], &w.code(0));
    assert_eq!(w.usdc.balance(&w.seller), PRICE);
}

#[test]
fn views_report_members_and_count() {
    let w = World::new();
    let (pool, b) = w.filled(2);
    assert_eq!(w.open(3), pool + 1);
    assert_eq!(w.app.pool_count(), 2);
    assert_eq!(w.app.token(), w.usdc.address);
    let view = w.app.pool(&pool);
    assert_eq!(view.members.len(), 2);
    assert_eq!(view.members.get(0).unwrap(), b[0]);
    assert_eq!(view.pool.sold, 2);
}

// --------------------------------------------------------- codes and theft

#[test]
fn wrong_or_borrowed_codes_pay_nothing() {
    let w = World::new();
    let (pool, b) = w.ready(2);
    assert!(!w.app.check_code(&pool, &b[0], &w.code(9)));
    assert!(w.app.check_code(&pool, &b[0], &w.code(0)));
    fails!(w.app.try_redeem(&pool, &b[0], &w.code(9)), Error::WrongCode);
    // Another buyer's valid code does not work either.
    fails!(w.app.try_redeem(&pool, &b[0], &w.code(1)), Error::WrongCode);
    // Nor does the public hash itself.
    let public = w.app.position(&pool, &b[0]).code_hash;
    fails!(w.app.try_redeem(&pool, &b[0], &public), Error::WrongCode);
    assert_eq!(w.usdc.balance(&w.seller), 0);
}

#[test]
fn a_position_settles_only_once() {
    let w = World::new();
    let (pool, b) = w.ready(2);
    w.app.redeem(&pool, &b[0], &w.code(0));
    fails!(
        w.app.try_redeem(&pool, &b[0], &w.code(0)),
        Error::AlreadySettled
    );
    fails!(w.app.try_dispute(&pool, &b[0]), Error::AlreadySettled);
    w.pass(DAY + 1);
    fails!(w.app.try_claim_no_show(&pool, &b[0]), Error::AlreadySettled);
    w.app.cancel(&pool, &w.seller);
    fails!(w.app.try_refund(&pool, &b[0]), Error::AlreadySettled);
    w.app.refund(&pool, &b[1]);
    fails!(w.app.try_refund(&pool, &b[1]), Error::AlreadySettled);
    assert_eq!(w.held(), 0);
}

#[test]
fn codes_are_worthless_before_the_pool_fills() {
    let w = World::new();
    let pool = w.open(2);
    let ada = w.join(pool, 1, 1);
    fails!(w.app.try_redeem(&pool, &ada, &w.code(1)), Error::WrongPhase);
}

// --------------------------------------------------------- joining, leaving

#[test]
fn unfilled_pool_refunds_everyone_after_the_deadline() {
    let w = World::new();
    let pool = w.open(3);
    let ada = w.join(pool, 1, 1);
    let bola = w.join(pool, 1, 2);
    fails!(w.app.try_refund(&pool, &ada), Error::WrongPhase);

    w.pass(3 * DAY); // the exact deadline still counts as open
    assert_eq!(w.phase(pool), Phase::Open);
    w.pass(1);
    assert_eq!(w.phase(pool), Phase::Failed);
    let late = w.buyer();
    fails!(
        w.app.try_join(&pool, &late, &1, &w.code(5)),
        Error::WrongPhase
    );
    w.app.refund(&pool, &ada);
    w.app.refund(&pool, &bola);
    assert_eq!(w.usdc.balance(&ada), WALLET);
    assert_eq!(w.usdc.balance(&bola), WALLET);
    assert_eq!(w.held(), 0);
}

#[test]
fn leaving_reopens_the_seat_until_the_pool_fills() {
    let w = World::new();
    let pool = w.open(2);
    let ada = w.join(pool, 1, 1);
    w.app.leave(&pool, &ada);
    assert_eq!(w.usdc.balance(&ada), WALLET);
    assert_eq!(w.app.pool(&pool).members.len(), 0);
    fails!(w.app.try_leave(&pool, &ada), Error::NotAMember);

    w.app.join(&pool, &ada, &1, &hash(&w.env, &w.code(7)));
    w.join(pool, 1, 2);
    fails!(w.app.try_leave(&pool, &ada), Error::WrongPhase);
}

#[test]
fn join_rejects_bad_requests() {
    let w = World::new();
    let pool = w.open(3);
    let h = w.code(1);
    let ada = w.join(pool, 1, 1);
    let bola = w.buyer();
    fails!(w.app.try_join(&pool, &ada, &1, &h), Error::AlreadyJoined);
    fails!(w.app.try_join(&pool, &bola, &0, &h), Error::BadShares);
    fails!(w.app.try_join(&pool, &bola, &3, &h), Error::BadShares);
    fails!(
        w.app.try_join(&pool, &w.seller, &1, &h),
        Error::ConflictOfInterest
    );
    fails!(
        w.app.try_join(&pool, &w.arbiter, &1, &h),
        Error::ConflictOfInterest
    );
    fails!(w.app.try_join(&99, &bola, &1, &h), Error::NoSuchPool);
    w.app.join(&pool, &bola, &2, &h);
    fails!(w.app.try_join(&pool, &w.buyer(), &1, &h), Error::WrongPhase);
}

#[test]
fn a_join_that_cannot_pay_changes_nothing() {
    let w = World::new();
    let pool = w.open(2);
    let broke = Address::generate(&w.env);
    assert!(w.app.try_join(&pool, &broke, &1, &w.code(1)).is_err());
    let view = w.app.pool(&pool);
    assert_eq!((view.pool.sold, view.members.len()), (0, 0));
    fails!(w.app.try_position(&pool, &broke), Error::NotAMember);
}

#[test]
fn open_rejects_bad_terms() {
    let w = World::new();
    let check = |edit: &dyn Fn(&mut Terms), err: Error| {
        let mut t = w.terms(4);
        edit(&mut t);
        fails!(w.app.try_open(&w.creator, &t), err);
    };
    let long = std::string::String::from_utf8(std::vec![b'a'; 81]).unwrap();
    check(&|t| t.title = String::from_str(&w.env, ""), Error::BadTitle);
    check(
        &|t| t.title = String::from_str(&w.env, &long),
        Error::BadTitle,
    );
    check(&|t| t.shares = 1, Error::BadShares);
    check(&|t| t.shares = MAX_SHARES + 1, Error::BadShares);
    check(&|t| t.price = 0, Error::BadPrice);
    check(&|t| t.price = -5, Error::BadPrice);
    check(&|t| t.price = i128::MAX, Error::BadPrice);
    check(&|t| t.arbiter = t.seller.clone(), Error::ConflictOfInterest);
    check(&|t| t.fund_by = START, Error::BadWindow);
    check(&|t| t.fund_by = 0, Error::BadWindow);
    check(&|t| t.fund_by = u64::MAX, Error::BadWindow);
    check(&|t| t.ready_secs = 0, Error::BadWindow);
    check(&|t| t.pickup_secs = MAX_WINDOW + 1, Error::BadWindow);
    check(&|t| t.ruling_secs = u64::MAX, Error::BadWindow);
    assert_eq!(w.app.pool_count(), 0);
}

#[test]
fn largest_allowed_pool_fills_and_settles() {
    let w = World::new();
    let (pool, b) = w.ready(MAX_SHARES);
    for (i, who) in b.iter().enumerate() {
        w.app.redeem(&pool, who, &w.code(i as u8));
    }
    assert_eq!(w.usdc.balance(&w.seller), PRICE * i128::from(MAX_SHARES));
}

// ---------------------------------------------------- timeouts, cancelling

#[test]
fn seller_who_misses_the_ready_deadline_loses_the_sale() {
    let w = World::new();
    let (pool, b) = w.filled(2);
    w.pass(2 * DAY + 1);
    assert_eq!(w.phase(pool), Phase::Defaulted);
    fails!(w.app.try_mark_ready(&pool), Error::WrongPhase);
    fails!(
        w.app.try_redeem(&pool, &b[0], &w.code(0)),
        Error::WrongPhase
    );
    for who in &b {
        w.app.refund(&pool, who);
        assert_eq!(w.usdc.balance(who), WALLET);
    }
}

#[test]
fn seller_cannot_claim_no_show_early() {
    let w = World::new();
    let (pool, b) = w.filled(2);
    fails!(w.app.try_claim_no_show(&pool, &b[0]), Error::WrongPhase);
    w.app.mark_ready(&pool);
    w.pass(DAY); // last second of the window
    fails!(w.app.try_claim_no_show(&pool, &b[0]), Error::WrongPhase);
    w.pass(1);
    w.app.claim_no_show(&pool, &b[0]);
    fails!(w.app.try_refund(&pool, &b[1]), Error::WrongPhase);
}

#[test]
fn cancel_rights() {
    let w = World::new();
    let stranger = w.buyer();
    let pool = w.open(2);
    let ada = w.join(pool, 1, 1);
    fails!(w.app.try_cancel(&pool, &stranger), Error::NotAllowed);
    fails!(w.app.try_cancel(&pool, &ada), Error::NotAllowed);
    w.app.cancel(&pool, &w.creator);
    fails!(w.app.try_cancel(&pool, &w.creator), Error::WrongPhase);
    w.app.refund(&pool, &ada);

    // Once filled, the creator can no longer pull the rug; the seller can.
    let (pool, b) = w.filled(2);
    fails!(w.app.try_cancel(&pool, &w.creator), Error::WrongPhase);
    w.app.cancel(&pool, &w.seller);
    fails!(
        w.app.try_redeem(&pool, &b[0], &w.code(0)),
        Error::WrongPhase
    );
    for who in &b {
        w.app.refund(&pool, who);
    }
    assert_eq!(w.held(), 0);
}

#[test]
fn money_is_still_reachable_after_storage_is_archived() {
    let w = World::new();
    let pool = w.open(2);
    let ada = w.join(pool, 1, 1);
    // Far beyond every entry's lifetime, with nobody touching the pool.
    w.env.ledger().with_mut(|l| {
        l.sequence_number += 10_000_000;
        l.timestamp += 400 * DAY;
    });
    w.app.refund(&pool, &ada);
    assert_eq!(w.usdc.balance(&ada), WALLET);
}

// --------------------------------------------------------------- disputes

#[test]
fn arbiter_splits_a_dispute_and_nobody_else_is_affected() {
    let w = World::new();
    let (pool, b) = w.ready(3);
    w.app.dispute(&pool, &b[0]);
    fails!(w.app.try_dispute(&pool, &b[0]), Error::InDispute);
    w.app.redeem(&pool, &b[1], &w.code(1));
    w.pass(DAY + 1);
    fails!(w.app.try_claim_no_show(&pool, &b[0]), Error::InDispute);
    w.app.claim_no_show(&pool, &b[2]);

    fails!(w.app.try_resolve(&pool, &b[0], &10_001), Error::BadSplit);
    fails!(w.app.try_resolve(&pool, &b[1], &5_000), Error::NotDisputed);
    w.app.resolve(&pool, &b[0], &7_000);
    assert_eq!(w.usdc.balance(&b[0]), WALLET - PRICE + PRICE * 7 / 10);
    assert_eq!(w.usdc.balance(&w.seller), 2 * PRICE + PRICE * 3 / 10);
    assert_eq!(w.held(), 0);
}

#[test]
fn split_rounding_never_loses_a_unit() {
    let w = World::new();
    let mut t = w.terms(2);
    t.price = 7;
    let pool = w.app.open(&w.creator, &t);
    let ada = w.join(pool, 1, 1);
    w.join(pool, 1, 2);
    w.app.mark_ready(&pool);
    w.app.dispute(&pool, &ada);
    w.app.resolve(&pool, &ada, &3_333);
    assert_eq!(w.usdc.balance(&ada), WALLET - 7 + 2);
    assert_eq!(w.usdc.balance(&w.seller), 5);
}

#[test]
fn silent_arbiter_means_the_buyer_is_refunded() {
    let w = World::new();
    let (pool, b) = w.ready(2);
    w.app.dispute(&pool, &b[0]);
    w.pass(4 * DAY); // last second for a ruling
    fails!(w.app.try_refund(&pool, &b[0]), Error::WrongPhase);
    w.pass(1);
    fails!(w.app.try_resolve(&pool, &b[0], &0), Error::WrongPhase);
    w.app.refund(&pool, &b[0]);
    assert_eq!(w.usdc.balance(&b[0]), WALLET);
}

#[test]
fn handing_over_the_code_settles_a_dispute() {
    let w = World::new();
    let (pool, b) = w.ready(2);
    w.app.dispute(&pool, &b[0]);
    w.app.redeem(&pool, &b[0], &w.code(0));
    fails!(w.app.try_resolve(&pool, &b[0], &10_000), Error::NotDisputed);
    assert_eq!(w.usdc.balance(&w.seller), PRICE);
}

#[test]
fn disputes_only_open_during_pickup() {
    let w = World::new();
    let (pool, b) = w.filled(2);
    fails!(w.app.try_dispute(&pool, &b[0]), Error::WrongPhase);
    w.app.mark_ready(&pool);
    w.pass(DAY + 1);
    fails!(w.app.try_dispute(&pool, &b[0]), Error::WrongPhase);
}

// ---------------------------------------------------------- authorization

#[test]
fn protected_calls_fail_without_a_signature() {
    let w = World::new();
    let pool = w.open(3);
    let ada = w.join(pool, 1, 0);
    let (ready_pool, b) = w.ready(2);
    let (disputed_pool, d) = w.ready(2);
    w.app.dispute(&disputed_pool, &d[0]);
    let (filled_pool, _) = w.filled(2);
    let bola = w.buyer();

    w.env.set_auths(&[]); // nobody signs from here on
    assert!(w.app.try_open(&w.creator, &w.terms(2)).is_err());
    assert!(w.app.try_join(&pool, &bola, &1, &w.code(1)).is_err());
    assert!(w.app.try_leave(&pool, &ada).is_err());
    assert!(w.app.try_mark_ready(&filled_pool).is_err());
    assert!(w.app.try_dispute(&ready_pool, &b[0]).is_err());
    assert!(w.app.try_resolve(&disputed_pool, &d[0], &0).is_err());
    assert!(w.app.try_cancel(&pool, &w.creator).is_err());
    assert!(w.app.try_cancel(&pool, &w.seller).is_err());

    // Redeeming is open to anyone who holds the code. It pays the seller.
    w.app.redeem(&ready_pool, &b[0], &w.code(0));
    assert_eq!(w.usdc.balance(&w.seller), PRICE);
}

#[test]
fn the_right_person_is_asked_to_sign() {
    let w = World::new();
    let (pool, b) = w.filled(2);
    w.app.mark_ready(&pool);
    assert_eq!(w.env.auths()[0].0, w.seller);
    w.app.dispute(&pool, &b[0]);
    assert_eq!(w.env.auths()[0].0, b[0]);
    w.app.resolve(&pool, &b[0], &5_000);
    assert_eq!(w.env.auths()[0].0, w.arbiter);
}

#[test]
fn settlement_emits_an_event() {
    let w = World::new();
    let (pool, b) = w.ready(2);
    w.app.redeem(&pool, &b[0], &w.code(0));
    let ours = w.env.events().all().filter_by_contract(&w.app.address);
    assert_eq!(ours.events().len(), 1);
}

// ------------------------------------------------- money is never created

/// Fires thousands of random calls, legal and illegal, at several pools at
/// once. After every call the contract must hold exactly the sum of its
/// unsettled positions, and at the end every position must be settleable.
#[test]
fn random_play_conserves_every_unit() {
    let mut settled_kinds = [0u32; 5];
    for seed in 1..=12u64 {
        let w = World::new();
        w.env.cost_estimate().budget().reset_unlimited();
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut rnd = |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % n
        };
        let people: StdVec<Address> = (0..5).map(|_| w.buyer()).collect();
        let pools: StdVec<u32> = (0..3).map(|i| w.open(2 + i)).collect();
        let supply = WALLET * people.len() as i128;

        let owed = || -> i128 {
            pools
                .iter()
                .flat_map(|p| people.iter().map(move |b| (p, b)))
                .filter_map(|(p, b)| w.app.try_position(p, b).ok())
                .map(|r| r.unwrap())
                .filter(|p| p.is_unsettled())
                .map(|p| p.amount)
                .sum()
        };

        for _ in 0..250 {
            let pool = pools[rnd(3) as usize];
            let i = rnd(5) as usize;
            let who = &people[i];
            let code = w.code(i as u8);
            match rnd(24) {
                0..=8 => {
                    let n = 1 + rnd(2) as u32;
                    let _ = w.app.try_join(&pool, who, &n, &hash(&w.env, &code));
                }
                9 => drop(w.app.try_leave(&pool, who)),
                10..=12 => drop(w.app.try_mark_ready(&pool)),
                13 => drop(w.app.try_redeem(&pool, who, &code)),
                14 => drop(w.app.try_redeem(&pool, who, &w.code(200))),
                15..=16 => drop(w.app.try_dispute(&pool, who)),
                17 => drop(w.app.try_resolve(&pool, who, &(rnd(10_001) as u32))),
                18 => drop(w.app.try_refund(&pool, who)),
                19 => drop(w.app.try_claim_no_show(&pool, who)),
                20 if rnd(12) == 0 => drop(w.app.try_cancel(&pool, &w.seller)),
                _ => w.pass(rnd(DAY / 6)),
            }
            assert_eq!(w.held(), owed(), "seed {seed}: vault does not match");
        }

        // Long after every deadline, nothing may be stuck.
        w.pass(200 * DAY);
        for p in &pools {
            for b in &people {
                if let Ok(Ok(pos)) = w.app.try_position(p, b) {
                    if pos.is_unsettled() {
                        let refunded = w.app.try_refund(p, b).is_ok();
                        assert!(refunded || w.app.try_claim_no_show(p, b).is_ok());
                    }
                    settled_kinds[w.app.position(p, b).state as usize] += 1;
                }
            }
        }
        assert_eq!(w.held(), 0);
        let total: i128 = people.iter().map(|b| w.usdc.balance(b)).sum();
        assert_eq!(total + w.usdc.balance(&w.seller), supply);
    }
    // The run is only meaningful if it reached every kind of ending.
    assert!(
        settled_kinds[2..].iter().all(|n| *n > 0),
        "{settled_kinds:?}"
    );
}
