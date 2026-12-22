use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, String, Vec};

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoSuchPool = 1,
    NotAMember = 2,
    /// The action is not available at this stage of the pool.
    WrongPhase = 3,
    BadTitle = 4,
    BadShares = 5,
    BadPrice = 6,
    BadWindow = 7,
    BadSplit = 8,
    /// Seller, arbiter and buyers must be different accounts.
    ConflictOfInterest = 9,
    AlreadyJoined = 10,
    AlreadySettled = 11,
    WrongCode = 12,
    InDispute = 13,
    NotDisputed = 14,
    NotAllowed = 15,
    Overflow = 16,
}

/// Everything a buyer agrees to by joining. Immutable once the pool is open.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    pub title: String,
    pub seller: Address,
    /// Neutral party who can rule on disputes, visible before anyone joins.
    pub arbiter: Address,
    /// Price of one share in the token's smallest unit.
    pub price: i128,
    /// Total shares. The pool fills only when all of them are sold.
    pub shares: u32,
    /// Unix time by which every share must be sold.
    pub fund_by: u64,
    /// Seconds the seller has, once filled, to mark the goods ready.
    pub ready_secs: u64,
    /// Seconds buyers have, once ready, to collect or dispute.
    pub pickup_secs: u64,
    /// Seconds the arbiter has, after pickup closes, to rule.
    pub ruling_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pool {
    pub creator: Address,
    pub terms: Terms,
    pub sold: u32,
    pub filled_at: Option<u64>,
    pub ready_at: Option<u64>,
    pub cancelled: bool,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Phase {
    /// Selling shares.
    Open = 0,
    /// Did not fill in time. Refunds are open.
    Failed = 1,
    /// Fully funded, waiting for the seller to have the goods ready.
    Filled = 2,
    /// Seller missed the ready deadline. Refunds are open.
    Defaulted = 3,
    /// Buyers can collect or dispute.
    Ready = 4,
    /// Pickup is over. No-shows go to the seller, disputes to the arbiter.
    Closing = 5,
    /// Called off. Refunds are open.
    Cancelled = 6,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum PositionState {
    Locked = 0,
    Disputed = 1,
    Paid = 2,
    Refunded = 3,
    Resolved = 4,
}

/// One buyer's stake in one pool.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Position {
    pub shares: u32,
    pub amount: i128,
    pub code_hash: BytesN<32>,
    pub state: PositionState,
}

impl Position {
    pub fn is_unsettled(&self) -> bool {
        matches!(self.state, PositionState::Locked | PositionState::Disputed)
    }
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PoolView {
    pub pool: Pool,
    pub phase: Phase,
    pub members: Vec<Address>,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Token,
    NextId,
    Pool(u32),
    Members(u32),
    Position(u32, Address),
}

#[contractevent]
pub struct PoolOpened {
    #[topic]
    pub pool_id: u32,
    pub creator: Address,
    pub seller: Address,
}

#[contractevent]
pub struct Joined {
    #[topic]
    pub pool_id: u32,
    #[topic]
    pub buyer: Address,
    pub shares: u32,
    pub amount: i128,
}

#[contractevent]
pub struct Left {
    #[topic]
    pub pool_id: u32,
    #[topic]
    pub buyer: Address,
}

#[contractevent]
pub struct Filled {
    #[topic]
    pub pool_id: u32,
}

#[contractevent]
pub struct Ready {
    #[topic]
    pub pool_id: u32,
}

#[contractevent]
pub struct Disputed {
    #[topic]
    pub pool_id: u32,
    #[topic]
    pub buyer: Address,
}

/// Emitted exactly once per position, whichever way it ends after funding.
#[contractevent]
pub struct Settled {
    #[topic]
    pub pool_id: u32,
    #[topic]
    pub buyer: Address,
    pub to_buyer: i128,
    pub to_seller: i128,
}

#[contractevent]
pub struct Cancelled {
    #[topic]
    pub pool_id: u32,
    pub caller: Address,
}
