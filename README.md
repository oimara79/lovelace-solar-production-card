# Solar Production Card

A standalone Home Assistant Lovelace card for a cumulative solar-energy sensor. It draws daily production as bars and the calendar month-to-date total as a line on a second scale. It uses Home Assistant's built-in long-term statistics API; no charting card, helper sensor, or runtime library is required.

## Requirements

- Home Assistant with the Recorder integration enabled.
- A cumulative energy sensor with long-term statistics. The sensor should have a supported energy unit such as `kWh` and a state class of `total` or `total_increasing`.
- Statistics available for the source sensor. Home Assistant creates these automatically for eligible sensors; check **Developer tools → Statistics** if the card reports that statistics are unavailable.

The card requests daily `change` statistics for the source entity. Its line accumulates those daily values from each calendar month's start, so the line resets on the first day of each month. The default chart shows the last 30 days; dates are interpreted in Home Assistant's configured time zone. Missing statistics are shown as gaps rather than assumed to be zero.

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
days: 30
```

| Option | Required | Default | Description |
| --- | --- | --- | --- |
| `entity` | Yes | — | Entity ID of the cumulative energy sensor. |
| `title` | No | `Solar production` | Card title. |
| `days` | No | `30` | Number of days shown, from 7 to 90. |
| `unit` | No | Sensor unit or `kWh` | Override the unit displayed in labels and tooltips. |

## Development

The card is a single JavaScript module with no runtime or build dependencies. Run its unit tests with Node.js:

```sh
npm test
```

## License

MIT. Update the copyright holder in `LICENSE` before publishing if you want it attributed to a person or organization.
