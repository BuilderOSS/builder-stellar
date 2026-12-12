//! The governance calls within the live network limits
//! (docs/qa/contract-test-pass-2026-12.md): `propose`, `propose_urgent`,
//! `cast_vote`, `queue`, the vetoer's `veto`, and `treasury.execute` of the
//! largest proposals (`MAX_PROPOSAL_ACTIONS` actions), on a tribe with the
//! fast track on, a vetoer, and a voter with a long checkpoint history (the
//! VS-01 weight reads two checkpoints).
//!
//! Each call is measured on an unlimited budget and compared with the limits
//! after, as in `governance.rs`: the test host records authorizations on a
//! shadow budget that inherits the limits.

use super::scenario::{fast, Actions, Tribe};
use super::*;

const TX_MAX_MEMORY: u64 = 41_943_040;

/// Runs `call`, prints its usage, and asserts the live per-transaction limits.
fn within_limits<T>(t: &Tribe, what: &str, call: impl FnOnce() -> T) -> T {
    t.e.cost_estimate().budget().reset_unlimited();
    let out = call();
    let r = t.e.cost_estimate().resources();
    let memory = t.e.cost_estimate().budget().memory_bytes_cost();
    let footprint = r.disk_read_entries + r.memory_read_entries;
    std::println!(
        "BUDGET {what}: cpu {}, memory {memory}, footprint {footprint}, writes {} ({} bytes), events {}",
        t.e.cost_estimate().budget().cpu_instruction_cost(),
        r.write_entries,
        r.write_bytes,
        r.contract_events_size_bytes
    );
    assert_within_limits(&t.e, what);
    assert!(memory < TX_MAX_MEMORY, "{what}: memory {memory}");
    assert!(
        footprint < TX_MAX_FOOTPRINT_ENTRIES,
        "{what}: footprint {footprint}"
    );
    assert!(
        r.disk_read_bytes < TX_MAX_DISK_READ_BYTES,
        "{what}: disk read {}",
        r.disk_read_bytes
    );
    t.e.cost_estimate().budget().reset_unlimited();
    out
}

/// `n` actions of `set_value`, `first` onwards, on `a`.
fn spends(t: &Tribe, mut a: Actions, first: u32, n: u32) -> Actions {
    for v in first..first + n {
        a = a.call(
            &t.e,
            &t.target.address,
            "set_value",
            vec![&t.e, v.into_val(&t.e)],
        );
    }
    a
}

#[test]
fn the_largest_governance_calls_fit_the_live_limits() {
    let members = 30;
    let t = Tribe::new(members);
    let vetoer = Address::generate(&t.e);
    t.governor.set_vetoer(
        &Some(vetoer.clone()),
        &Some(t.e.ledger().timestamp() + 30 * 86_400),
    );
    t.governor.accept_vetoer();
    t.governor.set_fast_track(&Some(fast(6_000, true)));
    // A long checkpoint history for member 0: tokens moved back and forth.
    for _ in 0..40 {
        t.token.transfer(t.m(0), t.m(1), &t.ids[0]);
        t.next_ledger(5);
        t.token.transfer(t.m(1), t.m(0), &t.ids[0]);
        t.next_ledger(5);
    }
    let all: std::vec::Vec<usize> = (0..members).collect();

    // The largest normal proposal, passed early and run.
    let big = spends(
        &t,
        t.blank("Spend", t.m(0)),
        1,
        governor::MAX_PROPOSAL_ACTIONS,
    );
    let id = within_limits(&t, "propose (20 actions)", || t.propose(&big, t.m(0)));
    t.open(&id);
    within_limits(&t, "cast_vote (long history)", || t.vote(&id, 1, &[0]));
    for &i in &all[1..] {
        if t.state(&id) != ProposalState::Active {
            break;
        }
        within_limits(&t, "cast_vote", || t.vote(&id, 1, &[i]));
    }
    assert_eq!(t.state(&id), ProposalState::Succeeded);
    within_limits(&t, "queue (20 actions)", || t.queue(&big));
    t.ready(&id);
    let ran = within_limits(&t, "treasury.execute (20 actions)", || t.execute(&big));
    assert_eq!(ran, Ok(id));
    assert_eq!(t.target.get_value(), governor::MAX_PROPOSAL_ACTIONS);

    // The largest urgent members' veto: the veto and 19 more actions.
    let victim = t.set_value(999, t.m(2));
    let victim_id = t.propose(&victim, t.m(2));
    // Passed and queued, so it outlives the veto's own vote.
    t.pass_to_queue(&victim, &victim_id, &all);
    let veto = spends(
        &t,
        t.veto_of(&victim_id, t.m(0)),
        100,
        governor::MAX_PROPOSAL_ACTIONS - 1,
    );
    let vid = within_limits(&t, "propose_urgent (veto + 19)", || {
        t.propose_urgent(&veto, t.m(0))
    });
    t.pass_to_queue(&veto, &vid, &all);
    let ran = within_limits(&t, "treasury.execute (veto + 19)", || t.execute(&veto));
    assert_eq!(ran, Ok(vid));
    assert_eq!(t.state(&victim_id), ProposalState::Canceled);

    // The vetoer's own veto.
    let other = t.set_value(998, t.m(3));
    let other_id = t.propose(&other, t.m(3));
    within_limits(&t, "veto (vetoer)", || t.governor.veto(&other_id, &vetoer));
    assert_eq!(t.state(&other_id), ProposalState::Canceled);
}
