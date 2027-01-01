idf_component_register(
  SRCS "main.c" "audio.c"
  PRIV_REQUIRES
    esp_adc
    esp_driver_i2s
    esp_driver_gpio
    esp_driver_rmt
    esp_driver_ledc
    espcoredump
    esp_driver_sdmmc
    esp_driver_spi
    esp_driver_usb_serial_jtag
    esp_driver_i2c
)
