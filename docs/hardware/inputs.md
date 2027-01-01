# Dial and touch wiring

## Dial

Sheet `CONN` identifies the [Alps SSCM110100][alps]. Each direction closes
one independent contact. A quadrature sequence would produce different
counts in GUITION’s decoders.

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

### Comparing the decoders

The replay used Clang to compile the C decoders and supplied synthetic
GPIO samples in place of hardware reads. The F118 and F318 archives contain
identical `demo/components/knob/iot_knob.c` files with SHA-256 digest
`ea55891282c10f4da491e19fd6504a8e2ed4e1660b8edc979ada61fb7f069d00`.
The GUITION demos and [Espressif knob 1.1.0][kn] used one debounce tick.

Both inputs started high, with direction reversal disabled. Each digit
encodes one sample as `2A + B`. The last three columns show the change in count.

| Stimulus | Samples | GUITION demos | [BSP test][kt] | Espressif knob |
| --- | --- | ---: | ---: | ---: |
| A pulse | 331111333 | −1 | −1 | 0 |
| B pulse | 332222333 | +1 | +1 | 0 |
| One low sample on A | 3331333 | −1 | 0 | 0 |
| A still held | 3333111111 | 0 | 0 | 0 |
| Quadrature control | 331111000022223333 | 0 | 0 | +2 |

The [BSP test][kinit] samples every 3 ms and requires two low samples
before release. The ZIP demos sample every 2 ms. A short pulse can therefore
register in one decoder and disappear in another. The replay cannot establish
contact bounce or minimum physical pulse width.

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
description, pp. 1–2](https://files.waveshare.com/wiki/common/CST816S_register_declaration.pdf)
names ChipID without specifying its value. GUITION’s archived
`esp_lcd_touch_cst816s.c` reads the count from `0x02` followed by X and Y,
each with four high bits then eight low bits.
A read from zero returns the 15-byte report
used by the factory firmware. Continued reads share one sample.

The part samples one contact every 10 ms of virtual time and pulses INT low
for 1 ms when the sample changes. [Short taps](../experiments/touch.md#short-taps) can
fall between scans or between guest reads. Release
reports zero contacts. Reset clears the reported sample and suppresses reads.
Gesture, pressure and additional contact fields stay at zero. Unsupported
register operations increment `unsupported` and return a NACK.

The booklet (p. 4) names CST816. The [GUITION example](../experiments/guition.md#display-and-touch)
uses a CST816S driver. The [English register description](https://files.waveshare.com/wiki/common/CST816S_register_declaration.pdf)
and [2019 SDK description](https://cdn.static.spotpear.com/uploads/picture/learn/common-lcd/lcd/1.28inch-round-lcd/CST816S%20Register%20Description-20190912.pdf)
both describe pulse width and normal scanning at 0xED and 0xEE (p. 3).
The SDK also lists sleep control at 0xE5. The virtual part rejects
configuration writes. Neither [guest trace](../experiments/touch.md#evidence)
establishes the fitted firmware's supported registers or IRQ policy.

[alps]: https://tech.alpsalpine.com/e/products/detail/SSCM110100/
[kinit]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L240-L271
[kn]: https://github.com/espressif/esp-iot-solution/blob/5f9cb98ae4d0e8153c4b4d1accf471214e5b6fe8/components/knob/iot_knob.c#L75-L206
[kt]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L91-L115
