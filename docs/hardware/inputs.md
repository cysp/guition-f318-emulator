# Dial and touch wiring

## Dial

Sheet `CONN` identifies the [Alps SSCM110100][alps]. Each direction closes
one independent contact. A quadrature sequence would produce different
counts in [GUITION’s decoders](../experiments/input.md#comparing-the-decoders).

Trace SW2 through `EC1_A/B` and the R52/R53 pull-ups on `CONN` to
GPIO3/2 on `PWR`. The second switch symbol (SW1 on `CONN`) uses different
nets, `EC2_A/B`, on FPC1 pins 22/20. The drawings give no basis for
treating these as a centre press. SW1 on `P_CONN` is the BOOT button.

The [virtual dial](../../parts/sscm110100/src/lib.rs) pulls A (GPIO3) or B
(GPIO2) low for 75 ms. Successive pulses start at least 120 ms apart.
These intervals are simulation defaults. If a pulse would start six or
more periods in the future, the part drops it and increments `dropped`.
The `sent` counter includes pulse requests made before a chip reset.
It cannot tell you how many turns the guest registered.

Keep these contact stimuli separate from [viewer scheduling](../architecture.md#timing-and-ownership).
Test both pins directly before interpreting a missed guest action.
The [Alps terminal diagram](https://tech.alpsalpine.com/cms.media/product_detail_fig_sscm_d_2_en_c050a52fa7.gif)
shows lever direction in the drawing's view. Clockwise direction on the
assembled dial and closures per detent remain unknown.

## Touch

Sheet `PWR` connects FPC2 pins 1–4 to INT, reset, SDA and SCL on GPIO8–11.
The [CST816 part](../../parts/cst816/src/lib.rs) uses active-low reset.
It returns `0xB5` at `0xA7`. GUITION’s board test and factory V1.0
[accepted four simulated IDs](../experiments/touch.md#evidence). The [register
description, pp. 1–2][en]
names ChipID without specifying its value. GUITION’s archived
`esp_lcd_touch_cst816s.c` reads the count from `0x02` followed by X and Y,
each with four high bits then eight low bits.
A read from zero returns the 15-byte report
used by the factory firmware. Continued reads share one sample.

Release reports zero contacts. Gesture, pressure and additional contact
fields stay at zero. [Short taps](../experiments/touch.md#short-taps) can
fall between scans or between guest reads.

### Normal scanning

The booklet (p. 4) names CST816. The [GUITION example](../experiments/guition.md#display-and-touch)
uses a CST816S driver. Compare the [English register description][en]
(pp. 3–5) and [2019 SDK description][sdk] (pp. 3, 5). Neither identifies
the fitted firmware. These are the [tested settings](../experiments/touch.md#configuration-probe)
of the virtual part.

| Register | Accepted values | Reset |
| --- | --- | --- |
| 0xED IrqPluseWidth | 1–200 in units of 0.1 ms low | 10 (1 ms) |
| 0xEE NorScanPer | 1–30 in units of 10 ms | 1 (10 ms) |
| 0xFA IrqCtl | Bit 5 EnChange, bit 6 EnTouch, either, both or neither | 0x20 (model choice) |

The part accepts consecutive timing bytes as in the [CST816S V1.4
transaction diagrams][sheet] (PDF p. 6). Reset holds the device off the
bus, clears the report and restores defaults. Unsupported operations
increment `unsupported` and return a NACK. Invalid settings leave the
configuration unchanged. Physical ACK and reset behaviour need checking.

The model scans at the first poll in each virtual period, using a grid
anchored at time zero. A period write selects the new grid. EnChange
includes movement and release. The SDK describes EnTouch as periodic
during contact. We use one opportunity per scan and combine both sources
into one pulse. Masking IRQs leaves reports current. While a requested
pulse is low, changes still update the report but can go unannounced,
including release. This avoids queuing stale edges under [esp-emu's
waveform rules][pulse]. A GPIO9 reset cannot cancel a submitted pulse.
The phase, cadence and overlap policy are assumptions.

The model stays in normal mode. V1.4 §§4.1–4.4 distinguish automatic
standby from commanded sleep. The SDK adds 0xE5 = 0x03 for sleep and
0xEB for long press timing (pp. 2–3). Leave these, 0xF9/FE automatic
sleep, 0xEC MotionMask, gesture IRQs and the IRQ pin test unsupported
pending [variant and timing checks](../measurements.md).

[en]: https://files.waveshare.com/wiki/common/CST816S_register_declaration.pdf
[sdk]: https://cdn.static.spotpear.com/uploads/picture/learn/common-lcd/lcd/1.28inch-round-lcd/CST816S%20Register%20Description-20190912.pdf
[sheet]: https://files.waveshare.com/wiki/common/CST816S_Datasheet_EN.pdf
[pulse]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1447-L1460
[alps]: https://tech.alpsalpine.com/e/products/detail/SSCM110100/
