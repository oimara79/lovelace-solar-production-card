# Solar Production Card

A standalone Home Assistant Lovelace card for a cumulative solar-energy sensor. It draws every day of the selected calendar month as bars and cumulative production as a line on a second scale. Optional month-specific targets add a daily-needed line and a cumulative target-pace line. The month picker is optional and hidden by default; when enabled, it defaults to the current month and includes the previous 23 months. It uses Home Assistant's built-in long-term statistics API; no charting card, helper sensor, or runtime library is required.

## Requirements

- Home Assistant with the Recorder integration enabled.
- A cumulative energy sensor with long-term statistics. The sensor should have a supported energy unit such as `kWh` and a state class of `total` or `total_increasing`.
- Statistics available for the source sensor. Home Assistant creates these automatically for eligible sensors; check **Developer tools → Statistics** if the card reports that statistics are unavailable.

The card requests daily `change` statistics for the source entity and renders the selected month from its first through its last calendar day. The current month includes future dates, which remain blank until statistics are available. The cumulative line starts at the beginning of the selected month. Dates are interpreted in Home Assistant's configured time zone. Missing statistics are shown as gaps rather than assumed to be zero.

When `monthly_targets` is configured, the daily-needed line is fixed at that month's target divided by the number of calendar days in the month. The target-pace line shows the ideal cumulative total for each day, increasing evenly from zero to the monthly target. Both target lines use the same unit as the source sensor.

The summary below the title compares the current month's actual total with the target pace through today, showing the difference in energy and as a percentage of that pace. For a previous month, it compares the completed monthly total with the full target. A comparison is omitted when the required daily statistics are incomplete.

## Install with HACS

1. Publish this project as a public GitHub repository. For HACS Dashboard plugin naming, use a repository name such as `lovelace-solar-production-card`.
2. In HACS, add the repository as a custom repository and choose **Dashboard**.
3. Install **Solar Production Card** and add its frontend resource if prompted.
4. Add the card to a dashboard using the YAML below.

## Manual installation

Copy `solar-production-card.js` into your Home Assistant `config/www` directory. Add `/local/solar-production-card.js` as a JavaScript module resource under **Settings → Dashboards → Resources**, then add the card YAML to a dashboard.

## Configuration

```yaml
type: custom:solar-production-card
entity: sensor.solar_panel_production_kwh
title: Solar production
show_month_picker: true
months_to_show: 24
monthly_targets:
  "01": 100
  "02": 120
  "03": 180
  "04": 250
  "05": 320
  "06": 350
  "07": 360
  "08": 330
  "09": 260
  "10": 190
  "11": 130
  "12": 100
```

The target values above are illustrative; replace them with your expected yields. If you omit `monthly_targets`, the card shows only actual production. If supplied, include a non-negative numeric target for every quoted month key from `"01"` through `"12"`.

| Option | Required | Default | Description |
| --- | --- | --- | --- |
| `entity` | Yes | — | Entity ID of the cumulative energy sensor. |
| `title` | No | `Solar production` | Card title. |
| `show_month_picker` | No | `false` | Show a month selector. When disabled, the card always displays the current month. |
| `months_to_show` | No | `24` | Number of month choices when the picker is enabled, including the current month. Set from 1 to 120. |
| `monthly_targets` | No | — | Map of `"01"`–`"12"` to that month's target energy, in the sensor's unit. |
| `unit` | No | Sensor unit or `kWh` | Override the unit displayed in labels and tooltips. |

## Development

The card is a single JavaScript module with no runtime or build dependencies. Run its unit tests with Node.js:

```sh
npm test
```

## License

MIT. Update the copyright holder in `LICENSE` before publishing if you want it attributed to a person or organization.
