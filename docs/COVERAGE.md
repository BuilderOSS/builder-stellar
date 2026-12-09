# Contract test coverage

Line, region, and function coverage of the contract crates, measured with
[`cargo llvm-cov`](https://github.com/taiki-e/cargo-llvm-cov) over the whole Cargo test suite. The
output is meant for the audit package.

## Run it

```bash
cargo install cargo-llvm-cov --locked   # once
pnpm contracts:coverage                 # or: bash scripts/coverage.sh [output-dir]
```

[`scripts/coverage.sh`](../scripts/coverage.sh) builds the WASM first (the e2e tests load it), runs
every test with instrumentation, and writes to `coverage/contracts/` (ignored by git):

| File | Contents |
| --- | --- |
| `summary.txt`, `summary.json` | Per file and in total |
| `lcov.info` | For coverage tools and editors |
| `html/index.html` | Browsable report, line by line |
| `README.txt` | The commit, the toolchain, and what the report leaves out |

The report covers contract source only. It leaves out the e2e harness, the test-only vote adapter
mock, each crate's test modules (such as `src/test.rs` and `governor/src/test_fast_track.rs`), and `common/src/testutils.rs`. Dependencies,
OpenZeppelin's crates included, are outside the workspace and never counted.

The figures count each crate's native test runs. Code that runs inside the Soroban VM is not
instrumented, so the e2e tests that drive the built WASM exercise code these numbers do not show.

## Latest run

8 December 2026, contract source as of `eca7cd1` (Governor 0.8.0 source, with the tests of the
[December 2026 contract test pass](qa/contract-test-pass-2026-12.md)), rustc 1.95.0, cargo-llvm-cov 0.9.2, on
macOS on Apple silicon.

| Crate | Lines | Regions | Functions |
| --- | ---: | ---: | ---: |
| auction | 98.2% (704 of 717) | 96.3% | 87.0% |
| common | 95.4% (395 of 414) | 96.0% | 75.0% |
| governor | 98.7% (1,378 of 1,396) | 97.9% | 94.7% |
| manager | 98.1% (1,892 of 1,928) | 97.0% | 85.2% |
| marketplace | 97.8% (1,031 of 1,054) | 96.3% | 88.5% |
| metadata | 97.7% (1,143 of 1,170) | 97.2% | 91.1% |
| minter | 99.2% (584 of 589) | 98.4% | 92.3% |
| nqg-votes | 97.5% (501 of 514) | 97.6% | 86.8% |
| token | 99.1% (844 of 852) | 99.3% | 99.0% |
| treasury | 99.4% (331 of 333) | 99.6% | 95.0% |
| **Total** | **98.2% (8,803 of 8,967)** | **97.5%** | **89.7%** |

Rerun the script for the commit you send to auditors; these figures change with every contract change.
