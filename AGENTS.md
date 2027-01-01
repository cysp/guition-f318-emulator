# Working on the F318 emulator

Keep application behaviour in the firmware and test expectations. Use the
same assembled board for every guest. Keep downloads, private references,
traces and generated images out of Git.

- **Before testing**, use the [verification guide](docs/verification.md)
  to rebuild affected outputs. Tests can pass against stale `dist/` files
  or guest images. Report which images ran and what the guest or display
  confirmed.
- **When changing TypeScript**, narrow untrusted values at the boundary.
  Use a discriminated union when the available data depends on the state.
  Run `npm run check` for type, lint and formatting checks.
- **When changing sessions, input or streaming**, preserve the
  [ownership and timing rules](docs/architecture.md). A second display
  reader consumes pending rows.
- **When changing wiring or peripherals**, check the
  [source discrepancies](docs/hardware.md). Specify diagnostic pins
  independently of `board.json`. Distinguish emulated observations from
  physical measurements.
- **When changing pixels or SPI**, check the [display profile](docs/hardware/display.md)
  for colour polarity and transfer boundaries. Check [pin routing limits](docs/experiments/display.md#spi-routing).
- **When changing factory tests**, preserve the [original captures and their provenance](docs/evidence/README.md).
  Require independent evidence before updating expected results.
- **When planning hardware work**, consult the [roadmap](docs/roadmap.md).
  Record findings in the relevant [hardware topic](docs/hardware.md)
  and [experiment](docs/verification.md#reproduce-a-result). For physical
  tests, start with the [measurement plan](docs/measurements.md).
