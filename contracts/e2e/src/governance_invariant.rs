//! A randomised governance invariant (docs/qa/contract-test-pass-2026-12.md),
//! the companion of `voting_invariant.rs` (which checks the Token's voting
//! units). Many tribes on the real Token, Governor, and Treasury, with a
//! fixed seed so a failure replays exactly: random members and holdings, a
//! random fast track (off, or on at a random threshold with early decision
//! on or off), an optional vetoer, and a random mix of normal and urgent
//! proposals, members' vetoes, and proposals with a failing action. Votes,
//! token transfers, vetoer vetoes, queues, and executions are interleaved at
//! random. After every step:
//!
//! 1. the weights cast on a proposal never exceed the voting supply at its
//!    snapshot, and each weight is at most the voter's snapshot votes (VS-01);
//! 2. a proposal decided before its vote ends has For at least its
//!    `fast_votes` and For above Against;
//! 3. a vetoed (Canceled) proposal never executes, and the target never takes
//!    its value;
//! 4. `treasury.execute` is atomic: a proposal with a failing action changes
//!    nothing and stays Queued.

use super::scenario::{fast, Actions, Tribe};
use super::*;
use std::collections::BTreeMap;
use std::vec::Vec as StdVec;

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.0 >> 33
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn chance(&mut self, percent: u64) -> bool {
        self.below(100) < percent
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    /// `set_value(value)`.
    Spend(u32),
    /// A members' veto of proposal `n`.
    Veto(usize),
    /// `set_value(value)` then an action that always fails.
    Broken(u32),
}

struct Tracked {
    kind: Kind,
    actions: Actions,
    id: BytesN<32>,
    urgent: bool,
    cast: u128,
    executed: bool,
    vetoed: bool,
}

/// Every proposal's value is unique, so the target's value says which ran.
#[test]
fn random_tribes_keep_the_governance_invariants() {
    let mut rng = Lcg(0x60ce_7a11_5eed_2026);
    let mut stats = BTreeMap::<&str, u32>::new();
    for round in 0..40u32 {
        let n = 1 + rng.below(7) as usize;
        let on = rng.chance(70);
        let config = fast(5_001 + rng.below(5_000) as u32, rng.chance(50));
        let t = Tribe::new(n);
        // Extra tokens, so weights differ.
        for i in 0..n {
            for _ in 0..rng.below(3) {
                t.token.mint(&t.minter, t.m(i));
            }
        }
        // A vetoer is named before the fast track is on: naming one with it
        // on needs a proposal at the threshold.
        let vetoer = if rng.chance(25) {
            let v = Address::generate(&t.e);
            t.governor
                .set_vetoer(&Some(v.clone()), &Some(t.e.ledger().timestamp() + 100_000));
            t.governor.accept_vetoer();
            Some(v)
        } else {
            None
        };
        if on {
            t.governor.set_fast_track(&Some(config.clone()));
        }
        t.next_ledger(1);

        let mut props: StdVec<Tracked> = StdVec::new();
        let count = 2 + rng.below(4) as usize;
        for k in 0..count {
            let proposer = t.m(rng.below(n as u64) as usize).clone();
            let value = round * 100 + k as u32 + 1;
            let kind = match rng.below(5) {
                0 | 1 if !props.is_empty() => Kind::Veto(rng.below(props.len() as u64) as usize),
                2 => Kind::Broken(value),
                _ => Kind::Spend(value),
            };
            let actions = match kind {
                Kind::Spend(v) => t.set_value(v, &proposer),
                Kind::Veto(target) => t.veto_of(&props[target].id, &proposer),
                Kind::Broken(v) => t.set_value(v, &proposer).call(
                    &t.e,
                    &t.target.address,
                    "set_value",
                    vec![&t.e, String::from_str(&t.e, "not a u32").into_val(&t.e)],
                ),
            };
            let urgent = on && rng.chance(50);
            let id = if urgent {
                t.propose_urgent(&actions, &proposer)
            } else {
                t.propose(&actions, &proposer)
            };
            props.push(Tracked {
                kind,
                actions,
                id,
                urgent,
                cast: 0,
                executed: false,
                vetoed: false,
            });
        }

        // Voting opens (both timings use 300 s of notice in the fixture).
        t.open(&props[0].id);
        // Random steps until everything is settled or a step budget runs out.
        for _ in 0..100 {
            check(&t, &props, round);
            match rng.below(10) {
                // Time passes.
                0 => t.next_ledger(20 + rng.below(90)),
                1 => {}
                // A transfer between members (after the snapshot: VS-01).
                2 if n > 1 => {
                    let from = rng.below(n as u64) as usize;
                    let to = rng.below(n as u64) as usize;
                    if from != to && t.token.owner_of(&t.ids[from]) == *t.m(from) {
                        t.token.transfer(t.m(from), t.m(to), &t.ids[from]);
                        *stats.entry("transfers").or_default() += 1;
                    }
                }
                // A vote.
                3..=6 => {
                    let p = rng.below(props.len() as u64) as usize;
                    let voter = t.m(rng.below(n as u64) as usize).clone();
                    let support = match rng.below(20) {
                        0..=11 => 1,
                        12..=16 => 0,
                        _ => 2,
                    };
                    let snapshot = t.governor.proposal_snapshot(&props[p].id);
                    let before = t.token.get_votes_at_checkpoint(&voter, &snapshot);
                    if let Ok(weight) = t.try_vote(&props[p].id, support, &voter) {
                        assert!(weight <= before, "round {round}: weight above the snapshot");
                        props[p].cast += weight;
                        *stats.entry("votes").or_default() += 1;
                    }
                }
                // The vetoer vetoes something.
                7 => {
                    if let Some(v) = &vetoer {
                        let p = rng.below(props.len() as u64) as usize;
                        if t.governor.try_veto(&props[p].id, v).is_ok() {
                            props[p].vetoed = true;
                            *stats.entry("vetoer vetoes").or_default() += 1;
                        }
                    }
                }
                // Queue or execute one proposal, picked at random, so a veto
                // and its target race in either order.
                _ => {
                    let first = rng.below(props.len() as u64) as usize;
                    for p in [first] {
                        match t.state(&props[p].id) {
                            ProposalState::Succeeded => {
                                t.queue(&props[p].actions);
                            }
                            ProposalState::Queued
                                if t.e.ledger().timestamp()
                                    >= t.governor.proposal(&props[p].id).eta =>
                            {
                                let value = t.target.get_value();
                                let r = t.execute(&props[p].actions);
                                match props[p].kind {
                                    Kind::Broken(_) => {
                                        assert!(r.is_err(), "round {round}");
                                        assert_eq!(t.target.get_value(), value);
                                        assert_eq!(t.state(&props[p].id), ProposalState::Queued);
                                        *stats.entry("atomic reverts").or_default() += 1;
                                    }
                                    Kind::Spend(v) => {
                                        assert_eq!(r, Ok(props[p].id.clone()), "round {round}");
                                        assert_eq!(t.target.get_value(), v);
                                        props[p].executed = true;
                                        *stats.entry("spends").or_default() += 1;
                                    }
                                    Kind::Veto(target) => {
                                        if r.is_ok() {
                                            props[p].executed = true;
                                            props[target].vetoed = true;
                                            *stats.entry("members' vetoes").or_default() += 1;
                                        } else {
                                            *stats.entry("vetoes refused").or_default() += 1;
                                        }
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
        check(&t, &props, round);
        // A vetoed proposal never ran and never will.
        for p in &props {
            if p.vetoed {
                assert!(!p.executed, "round {round}: a vetoed proposal ran");
                assert_eq!(t.state(&p.id), ProposalState::Canceled);
                t.at(t.e.ledger().timestamp() + 3_600);
                assert!(t.execute(&p.actions).is_err());
                if let Kind::Spend(v) = p.kind {
                    assert_ne!(t.target.get_value(), v, "round {round}");
                }
            }
        }
        *stats.entry("tribes").or_default() += 1;
    }
    // The random walk reached every branch at least once.
    for key in [
        "votes",
        "transfers",
        "spends",
        "atomic reverts",
        "members' vetoes",
        "vetoer vetoes",
    ] {
        assert!(
            stats.get(key).copied().unwrap_or(0) > 0,
            "never: {key} ({stats:?})"
        );
    }
    std::println!("{stats:?}");
}

/// Invariants 1 and 2 for every proposal, now.
fn check(t: &Tribe, props: &[Tracked], round: u32) {
    for p in props {
        let info = t.governor.proposal(&p.id);
        let supply = t.token.get_total_supply_at_checkpoint(&info.vote_snapshot);
        let counts = t.counts(&p.id);
        let sum = counts.for_votes + counts.against_votes + counts.abstain_votes;
        assert_eq!(sum, p.cast, "round {round}");
        assert!(sum <= supply, "round {round}: {sum} cast > {supply} supply");
        let record = t.governor.proposal_fast_track(&p.id);
        assert_eq!(record.as_ref().is_some_and(|r| r.urgent), p.urgent);
        let now = t.e.ledger().timestamp();
        if info.state == ProposalState::Succeeded && now < info.vote_end {
            let record = record.expect("only a record decides early");
            assert!(counts.for_votes >= record.fast_votes, "round {round}");
            assert!(counts.for_votes > counts.against_votes, "round {round}");
            assert!(record.fast_votes * 2 > supply, "round {round}");
        }
        if info.state == ProposalState::Succeeded && p.urgent {
            assert!(counts.for_votes >= record_votes(t, &p.id), "round {round}");
        }
    }
}

fn record_votes(t: &Tribe, id: &BytesN<32>) -> u128 {
    t.governor.proposal_fast_track(id).unwrap().fast_votes
}
