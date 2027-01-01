# Power and feedback

## Ring placement

Align the outlines of `P-TOP` and `P-BOT` with USB3 at six o'clock and
the speaker on the right. Keep the mirrored labels as printed on `P-BOT`.
Following the chain on `P_RGB` predicts LED13 at six, LED2 at five,
LED4 at three, LED7 at twelve and LED10 at nine. This gives a reference
for a one-LED chase. Looking from the opposite face reverses the order.

## Switched supply and ADC

The 66 × 26 mm enclosure houses a switched supply.
Sheet `P_PWR` shows a TP4055 charger and two paths to POWER_SYS, from
USB through D2 and from BAT+ through Q1. SW3 switches POWER_SYS to VCC_OUT.
R14 (15 kΩ) and R21 (10 kΩ) divide that rail down to BAT_ADC. At 3.7 V
the ideal divider draws 148 µA and presents 1.48 V. Sheet `P_CONN` labels
VCC_OUT as 5V and routes BAT_ADC to GPIO51. The supply can vary with the
power source and load. A reading alone cannot establish battery charge.

[Espressif’s manual][adc-trm] (table 40.2-1 and §§40.4.2.1–4) calls GPIO51
the positive input of ADC2 pair 0. In single-ended mode selector 1 reads
that pad against ground, matching [ESP-IDF channel 1][adc-pads].
[GUITION’s BSP][adc-bsp] agrees on the channel but specifies 12 dB.
The pinned [S31 implementation][adc-caps] accepts only 0 dB. Changing
just the [diagnostic](../experiments/power-and-feedback.md#adc) to 12 dB produced
`ESP_ERR_INVALID_ARG` in [channel setup][adc-init], before conversion.

## Haptic driver

On `CONN`, U13 is a DRV2605LDGSR with EN tied high, IN/TRIG grounded
and outputs labelled LRA_N and LRA_P. Sheet `PWR` connects it to the
touch bus on GPIO10/11. [TI SLOS854D][ti] gives the pinout (p. 5),
7-bit address 0x5A (p. 26) and register map (pp. 35–39, 46).

The [sequencer](../../parts/init_stub/src/drv2605l.rs) supports software
reset, standby and internal triggers. Setting GO in active mode 0 starts
the sequence. A zero entry or the eighth slot ends it. Clearing GO or
entering standby stops it. The [diagnostic](../experiments/power-and-feedback.md#drv2605l)
uses TI’s 10 ms wait units. The part counts from the first emulator poll
after GO. If the chip clock rewinds, it preserves the remaining duration.

TI lists effect names (pp. 63–64) without a complete duration table.
The model budgets one nominal 5 ms playback interval per ROM effect in
a nonempty library. This estimate is independent of effect ID. Other
modes, calibration, timing adjustments and actuator motion are unmodelled.

[adc-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1460
[adc-pads]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/adc_channel.h#L27-L32
[adc-bsp]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L91-L99
[adc-caps]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/soc_caps.h#L145-L153
[adc-init]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_adc/adc_oneshot.c#L196-L203
[ti]: https://www.ti.com/lit/ds/symlink/drv2605l.pdf
