# GUITION board test on the virtual F318

The [published example][example] booted unchanged on Apple Silicon with
esp-emu 1.7.0. Display and touch worked. The first failure was mounting
the card on slot 0, the [F318 host’s explicit setting](../../host/session.ts).
The speaker test reported completion even though no I²S frames reached
the codec. Keep the [board wiring](../hardware.md) and slot 0 until
measurements resolve the discrepancies.

## Reproduce

After [building the public guests](../verification.md#full-public-verification),
run the following in Bash from the repository root with a fresh checkout
of GUITION under the ignored `.local` directory.

```sh
export IDF_TOOLS_PATH="$PWD/.local/idf-tools"
source .local/idf/export.sh
git clone --filter=blob:none --no-checkout https://github.com/Guition-JC/Guition.git .local/guition-upstream
git -C .local/guition-upstream sparse-checkout set components/board/guition_boards
git -C .local/guition-upstream checkout --detach df479feaa903231bcdd60217b66647a6c8fce183
project=.local/guition-upstream/components/board/guition_boards/examples/guition_boards_test
(
  cd "$project"
  idf.py --preview set-target esp32s31
  idf.py --preview bmgr -b jc3636f318
  idf.py --preview merge-bin
)
cp "$project/build/merged-binary.bin" .local/guition.bin
```

ESP-IDF 6.1 resolved the wildcard dependency to guition_boards 0.3.0.
The installed `jc3636f318` directory matched the checkout byte for byte.
Check `dependencies.lock` for ESP Board Manager 0.7.3~1, esp_codec_dev
2.0.0 and LVGL 9.6.0. Confirm capacitive touch and SD in `sdkconfig`,
and `audio.bin` at 0x310000 in `build/flash_args`. Keep the merged
image as a control. This build's SHA-256 was
`94d58cb6e9cdb9a6af19b3f55bce3dd596d0a0d1f5323f0cec0feb44539c4574`.
Build metadata can change the digest.

Use a fresh process and working directory for each [native script][scripts].
This example taps the speaker test at (181,245) after 2,300 virtual ms,
releases after 175 ms and captures the result 6,900 ms later. Adapt the
coordinates, delays and captures for the other tests below.

```sh
root=$PWD
run=$(mktemp -d "$root/.local/guition.XXXXXX")
cp .local/guition.bin "$run/flash.bin"
cat >"$run/steps.json" <<'JSON'
{"name":"speaker","steps":[
  {"delay":"2300ms"},{"control":"part touch input down:181,245"},
  {"delay":"175ms"},{"control":"part touch input up"},
  {"delay":"6900ms"},{"control":"part display screenshot result.png"}
]}
JSON
(
  cd "$run"
  RUST_LOG=warn ESP_EMU_DISABLE_AUTOUPDATES=1 "$root/dist/esp-emu" --chip esp32s31 \
    --firmware flash.bin --console uart0 --cosim-board "$root/dist/board/board.json" \
    --sd "$root/dist/resources/card.img,ro,slot=0" --net user,restrict=yes \
    --log-color never --timeout 90s --script steps.json --cosim-log trace.jsonl \
    --cosim-log-filter BusRequest,BusReply,GpioLevel,I2sFormat,I2sOut \
    --part-wav codec=speaker.wav >guest.log 2>emulator.log
)
```

Check for `Script: completed` in `$run/emulator.log` before interpreting
the output. The timeout uses wall time. A truncated run can leave an
empty WAV. Compare the logs, trace, screenshot and WAV under `$run`. For each
variant change just the indicated setting in a disposable checkout.
Generated C files live in `$project/components/gen_bmgr_codes`.
Run `(cd "$project" && idf.py --preview merge-bin)` and use
`cp "$project/build/merged-binary.bin" "$run/flash.bin"` in place of
the control copy above. Restore the edits and rebuild before the next
comparison. The restored image matched the original byte for byte.

## Display and touch

**Screen colors (Y=82).** Starting 500 ms after release, five screenshots
one second apart contained solid red, green, blue, white and black in
order. All 129,600 pixels matched in each frame.

**Touch test (Y=140).** [Board Manager][touch] shifts the generated
8-bit address 0x2A right once. I²C0 probed 0x15 and read 181 from 0xA7.
Wait 350 ms after release, press at (261,151), move to (152,267) and
release, holding each position for 175 ms. Register 2 returned
`01 01 05 00 97` then `01 00 98 01 0b`. Both positions were white
260 ms after release.
Changing only `i2c_addr` in `gen_board_device_config.c` to 0x15
triggered the odd-address check before any touch request. The menu
showed “Touch initialization failed”. Restoring 0x2A restored touch.

**SPI routing.** The generated data pins were 14–17. The trace reported
[D0 on GPIO11](display.md#spi-routing) before touch setup and GPIO14
afterwards. All 1,017 quad writes in the touch run reported D3 on GPIO9.
Changing only `.rst_gpio_num` from −1 to 9 in `gen_board_device_config.c`
put touch reset on that pad. All 1,017 then reported D3 on GPIO17 with
an identical final image. GPIO9 can also select [SPI2 HOLD directly][hold].
These are emulator reports. Sheet `PWR` routes touch reset to FPC2 pin 2
and D3 to pin 13.

## SD card

**SD card (Y=299).** Use the [test card](../../tests/firmware/music.ts)
to distinguish a real directory read from an empty result.

```sh
node --input-type=module <<'JS'
import { writeFileSync } from "node:fs";
import { musicCard } from "./tests/firmware/music.ts";
writeFileSync(".local/music.img", musicCard().card);
JS
```

Change only `.slot` in `gen_board_device_config.c`. Repeat each image
with `--sd "$root/.local/music.img,ro,slot=0"` and then `slot=1`. At 1,300 ms
after release both the menu and serial output distinguished the outcomes.

| Guest setting | Card on 0 | Card on 1 |
| --- | --- | --- |
| Published slot 1 | OCR timeout 0x107 | One directory, MUSIC |
| Slot 0 | One directory, MUSIC | OCR timeout 0x107 |

With [no slot argument][attachment], esp-emu followed the published
guest and showed MUSIC. Omitting the slot can hide the discrepancy.
Even successful mounts first logged a missing device handle before
initialisation. The guest printed CLK=24, CMD=25, D0–D3=20–23 and width=4.
Those settings alone cannot establish [which pads the driver selected](storage.md#can-the-same-pins-select-either-slot).

## Speaker

**Speaker test (Y=245).** Wait 6,900 ms after release. Compare
`--part-wav codec=speaker.wav` with a separate run replacing that option
with `--i2s-instance 0 --i2s-wav raw.wav`.

- The guest configured GPIO47 for DOUT and GPIO45 for DIN. Raw I²S0
  contained the whole [bundled tone][audio] but the codec listening
  on GPIO45 received zero frames.
- Swapping DOUT/DIN to 45/47 in both directions in
  `gen_board_periph_config.c` delivered the same 255,360 stereo frames
  as the original raw recording. Starting at frame 1,440, each of the
  80,000 mono samples in `assets/audio/tone.wav` appeared three times
  on each channel at 48 kHz. Restoring the original map lost delivery again.
- All 152 two-byte codec writes and the GPIO49 low/high/low sequence
  matched between maps. Both DAC levels reached 0x9E during playback.
  Applying [−16.5 dB](../hardware/audio.md#codec-controls) to each identical
  channel and rounding matched every mono sample, including silence.
  The guest also logged a GPIO49 conflict and an RX disable error during
  the test. Neither prevented completion.

This isolates virtual routing. Check [continuity and clocks](../hardware/audio.md#audio-wiring)
before driving either pin arrangement on hardware.

## Recording

**Record / replay (Y=193).** With either pin map, [GUITION][audio]
requested four channels with mask 0x1 on standard I²S.
[esp_codec_dev][mask] rejected partial channel selection (0x106)
before reading samples. In a disposable copy of `main/test_audio.c`
set `format.channel_mask = 15;` after `format.channel = 4;`. This let
the test report completion. Restoring mask 1 restored the error.

With the full mask and the 45/47 map, set the [1 and 2 kHz inputs](audio.md#es8389)
250 ms before the press and wait 11 seconds after release. Include
`I2sIn` in the trace filter. The driver mapped four 16-bit channels
to two 32-bit words at 16 kHz. The ES8389 ADC stayed at 16 bits
(0x20 = 0x60), with TDM and DAC reference insertion off.

With the same modified image, the original codec sent no input at
that width. All 255,600 mono output samples were zero. With
[32-bit capture](audio.md#capture-in-32-bit-slots) the display
again reported completion, but now 120,000 mono samples were nonzero.
The unmodified example still failed at channel selection.

**Check the buffer before replay.** Print the first 64 signed 16-bit
values and CRC32 of all 160,000 bytes after the read loop in
`capture()`. The buffer matched the start of the 32-bit RX stream
(CRC32 `23d86a73`). Little-endian halfwords repeated in the order
zero, ADC1, zero, ADC2. The two active positions had 2,500 and 5,000
sign changes over 20,000 stereo frames. At 16 kHz this is **1.25 seconds
of stereo input**. The example treated all 80,000 halfwords as mono
samples, duplicating each to both channels for three frames at 48 kHz.
All five seconds of replay matched that layout and the expected
−16.5 dB mix. This does not demonstrate five seconds of capture
from one microphone.

## Battery ADC

The application never opens `adc_battery`. In a separate probe include
`esp_board_periph.h` and call `esp_board_periph_init("adc_battery")`
after `esp_board_manager_print_board_info()` in `main/app_main.c`.
The generated ADC2 channel 1 configuration failed with
`ESP_ERR_INVALID_ARG` during channel setup. Changing only
`ADC_ATTEN_DB_12` to `ADC_ATTEN_DB_0` in `gen_board_periph_config.c`
succeeded. Restoring 12 dB reproduced the failure. See the [divider
diagnostic](power-and-feedback.md#adc) for voltage checks.

[hold]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/io_mux_reg.h#L192-L193
[scripts]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#run-scripts
[attachment]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/CLI.md#L295-L300
[example]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/README_EN.md
[touch]: https://github.com/espressif/esp-board-manager/blob/a00b85b22c28831693529a6af01a1f842529ae3b/esp_board_manager/devices/dev_lcd_touch/dev_lcd_touch_sub_i2c.c#L60-L89
[audio]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_audio.c
[mask]: https://github.com/espressif/esp-audio-dev/blob/2126e67cf015cfadab426ee817e4a0b92c1e3769/esp_codec_dev/src/codec_dev_i2s_bus.c#L119-L127
