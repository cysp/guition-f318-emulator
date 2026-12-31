# F318 display in esp-emulator

**The [factory V1.0 test](evidence/README.md) produced readable pixels with the stock CO5300.** The [GUITION panel factory](https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/setup_device.c#L13-L25) enables QSPI and supplies its own ST77916 commands. The [2.0.2 driver](https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L140-L158) and [Mosaico parser](https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L169-L195) agree on the write headers. This is a source comparison. GUITION [marks the configuration hardware unverified](https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L1), and the exact two-pixel bus trace below remains unverified.

Use just the display entry from [Mosaico](https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/boards/mosaico/board.json) with [F318 pins](https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L42-L72). [GUITION](https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L37-L72) specifies mode 0, 80 MHz, 32 command bits, 8 parameter bits and RGB565 big-endian. The isolated write test can omit TE. For factory V1.0 add `"TE":19` inside pins as in the [tested profile](../board.json). The binary enables falling-edge synchronisation.

```json
{"display":{"module":"co5300.wasm","pins":{"CS":13,"SCK":12,"D0":14,"D1":15,"D2":16,"D3":17}}}
```

## Proposed check

Ask the [driver](https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L474-L500) to draw two pixels at (179, 180) with exclusive end (181, 181). Expect three chip-select intervals, in hex.

| Operation | Header | Payload |
|---|---|---|
| CASET | `02 00 2A 00` | `00 B3 00 B4` |
| RASET | `02 00 2B 00` | `00 B4 00 B4` |
| RAMWR | `32 00 2C 00` | `F8 00 07 E0` (red then green in memory) |

Then draw a full 259,200-byte frame with distinct rows. Check continuity across transfers. [ESP-IDF v6.0](https://github.com/espressif/esp-idf/blob/v6.0/components/esp_lcd/spi/esp_lcd_panel_io_spi.c#L338-L401) holds CS between the single-line header and quad pixel chunks. The [part](https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L348-L402) preserves partial pixels and advances through inclusive windows. The board requests a 7,200-byte maximum transfer size. Check actual chunk boundaries in the trace.

## Changes for a faithful preview

- Set the [framebuffer dimensions](https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L27-L28) to 360 × 360 and mask the round aperture in the viewer. Stock output places an unrotated full frame in the upper left of 480 × 480.
- Track [ST77916 command sets](https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L459-L466) via `F0` and ignore unsupported vendor settings explicitly. [GUITION’s table](https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/lcd_init_commands.h#L188-L191) returns to set zero and sends INVON, sleep out, then display on. [Stock rendering](https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L237-L275) therefore shows cyan and magenta for the test pair at full brightness. Compare a real colour chart before choosing panel polarity.
- Model active-low reset on GPIO18 and [LEDC backlight on GPIO7](https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L54-L71) separately if testing blanking or restart. [CO5300](https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L147-L195) has neither input and returns zeroes on reads. Its [read opcode](https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L33-L37) is `03`, while [ST77916 defines](https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L24-L26) `0B`. A passing write test establishes no readback or physical timing guarantees.
