# GUITION board test on the virtual F318

The [published example][example] booted unchanged on Apple Silicon with
esp-emu 1.7.0. Display and touch worked. The first failure was mounting
the card on the emulator’s default slot 0. The speaker test reported
completion even though no data reached the codec. Keep the [board wiring](hardware.md)
and slot 0 until measurements resolve the discrepancies.

## Reproduce

After [building the public guests](verification.md#full-public-verification),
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

Use [native control](verification.md#native-control) with a fresh copy of
that image, `--console uart0`, the same assembled board and `--cosim-log trace.jsonl`.
For each test start a new process, wait 2,300 virtual ms, press at X=181
and the Y below for 175 ms, then release. Compare the guest log with
`part display screenshot result.png` and the trace. Keep the generated
files local. Generated C files live under `components/gen_bmgr_codes`.
For each comparison edit just the indicated setting in a disposable build, run
`idf.py --preview merge-bin`, then restore. Rebuilding after restoration
reproduced the original image byte for byte.

## Display and touch

**Screen colors (Y=82).** Starting 500 ms after release, five screenshots
one second apart contained solid red, green, blue, white and black in
order. All 129,600 pixels matched in each frame.

**Touch test (Y=140).** [Board Manager][touch] shifts the generated
8-bit address 0x2A right once. I²C0 probed 0x15 and read 181 from 0xA7.
Pressing (261,151) and moving to (152,267) returned `01 01 05 00 97`
and `01 00 98 01 0b` from register 2. Both positions turned white.
Changing only `i2c_addr` in `gen_board_device_config.c` to 0x15
triggered the odd-address check before any touch request. The menu
showed “Touch initialization failed”. Restoring 0x2A restored touch.

## SD card

**SD card (Y=299).** Use the [test card](../tests/firmware/music.ts)
to distinguish a real directory read from an empty result.

```sh
node --input-type=module <<'JS'
import { writeFileSync } from "node:fs";
import { musicCard } from "./tests/firmware/music.ts";
writeFileSync(".local/music.img", musicCard().card);
JS
```

Change only `.slot` in `gen_board_device_config.c`. Repeat each image
with `--sd .local/music.img,ro,slot=0` and then `slot=1`. At 1,300 ms
after release both the menu and serial output distinguished the outcomes.

| Guest setting | Card on 0 | Card on 1 |
| --- | --- | --- |
| Published slot 1 | OCR timeout 0x107 | One directory, MUSIC |
| Slot 0 | One directory, MUSIC | OCR timeout 0x107 |

Even successful mounts first logged a missing device handle before
initialisation. The guest printed CLK=24, CMD=25, D0–D3=20–23 and width=4.
Those settings alone cannot establish [which pads the driver selected](verification.md#can-the-same-pins-select-either-slot).

## Speaker

**Speaker test (Y=245).** Wait 6,900 ms after release. Compare
`--part-wav codec=speaker.wav` and a separate run with
`--i2s-instance 0 --i2s-wav raw.wav`. To include PCM in the trace add
`--cosim-log-filter BusRequest,BusReply,GpioLevel,I2sFormat,I2sOut`.

- The published pin map transmitted on GPIO47. Raw I²S contained the
  whole [bundled tone][audio] but the codec received zero frames.
- Swapping DOUT/DIN to 45/47 in both directions in
  `gen_board_periph_config.c` delivered the same 255,360 stereo frames
  as the original raw recording. Starting at frame 1,440, each of the
  80,000 mono samples in `assets/audio/tone.wav` appeared three times
  on each channel at 48 kHz. Restoring the original map lost delivery again.
- All 152 two-byte codec writes and the GPIO49 low/high/low sequence
  matched between maps. Both DAC levels reached 0x9E during playback.
  Applying [−16.5 dB](hardware.md#codec-controls) to each identical
  channel and rounding matched every mono sample, including silence.
  The guest also logged a GPIO49 conflict and an RX disable error during
  the test. Neither prevented completion.

This isolates virtual routing. Check [continuity and clocks](hardware.md#audio-wiring)
before driving either pin arrangement on hardware.

## Recording

**Record / replay (Y=193).** With either pin map, [GUITION][audio]
requested four channels with mask 0x1 on standard I²S.
[esp_codec_dev][mask] rejected partial channel selection (0x106)
before reading samples. In a disposable copy of `main/test_audio.c`
set `format.channel_mask = 15;` after `format.channel = 4;`. This let
the test report completion. Restoring mask 1 restored the error.

With the full mask and the 45/47 map, setting [1 and 2 kHz inputs](verification.md#es8389)
250 ms before the press still yielded only silence. All 255,600 mono
samples were zero at 11 seconds after release. RX requested two 32-bit slots at
16 kHz. The [virtual codec](../parts/init_stub/src/es8389.rs) supplies
only two 16-bit slots. The full mask changes the capture layout and
does not establish correct microphone selection or duration.

## Battery ADC

The application never opens `adc_battery`. In a separate probe include
`esp_board_periph.h` and call `esp_board_periph_init("adc_battery")`
after `esp_board_manager_print_board_info()` in `main/app_main.c`.
The generated ADC2 channel 1 configuration failed with
`ESP_ERR_INVALID_ARG` during channel setup. Changing only
`ADC_ATTEN_DB_12` to `ADC_ATTEN_DB_0` in `gen_board_periph_config.c`
succeeded. Restoring 12 dB reproduced the failure. See the [divider
diagnostic](verification.md#adc) for voltage checks.

[example]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/README_EN.md
[touch]: https://github.com/espressif/esp-board-manager/blob/a00b85b22c28831693529a6af01a1f842529ae3b/esp_board_manager/devices/dev_lcd_touch/dev_lcd_touch_sub_i2c.c#L60-L89
[audio]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_audio.c
[mask]: https://github.com/espressif/esp-audio-dev/blob/2126e67cf015cfadab426ee817e4a0b92c1e3769/esp_codec_dev/src/codec_dev_i2s_bus.c#L119-L127
