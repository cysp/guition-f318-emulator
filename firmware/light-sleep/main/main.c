#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_sleep.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <inttypes.h>
#include <stdio.h>

enum { DIAL_A = 3, DIAL_B = 2 };

void app_main(void) {
  ESP_ERROR_CHECK(uart_driver_install(UART_NUM_0, 256, 0, 0, NULL, 0));
  gpio_config_t inputs = {.mode = GPIO_MODE_INPUT,
                          .pin_bit_mask = BIT64(DIAL_A) | BIT64(DIAL_B),
                          .pull_up_en = GPIO_PULLUP_ENABLE};
  ESP_ERROR_CHECK(gpio_config(&inputs));
  ESP_ERROR_CHECK(esp_sleep_enable_timer_wakeup(150000));

  for (unsigned cycle = 0;; cycle++) {
    // Establish timer behaviour both at rest and during a B pulse.
    if (cycle == 2) {
      ESP_ERROR_CHECK(gpio_wakeup_enable(DIAL_B, GPIO_INTR_LOW_LEVEL));
      ESP_ERROR_CHECK(esp_sleep_enable_gpio_wakeup());
    }

    printf("SLEEP %u A=%d B=%d\n", cycle, gpio_get_level(DIAL_A),
           gpio_get_level(DIAL_B));
    ESP_ERROR_CHECK(uart_wait_tx_done(UART_NUM_0, pdMS_TO_TICKS(100)));
    int64_t start = esp_timer_get_time();
    esp_err_t err = esp_light_sleep_start();
    int64_t elapsed = esp_timer_get_time() - start;
    printf("WAKE %u %s mask=%#" PRIx32 " A=%d B=%d us=%" PRId64 "\n", cycle,
           esp_err_to_name(err), esp_sleep_get_wakeup_causes(),
           gpio_get_level(DIAL_A), gpio_get_level(DIAL_B), elapsed);

    while (!gpio_get_level(DIAL_A) || !gpio_get_level(DIAL_B))
      vTaskDelay(1);
    printf("READY %u A=%d B=%d\n", cycle, gpio_get_level(DIAL_A),
           gpio_get_level(DIAL_B));
    uint8_t byte;
    if (uart_read_bytes(UART_NUM_0, &byte, 1, portMAX_DELAY) == 1)
      printf("RX %u %u\n", cycle, byte);
  }
}
