const DEFAULT_DAYS = 30;
const MAX_DAYS = 90;
const SVG_NS = "http://www.w3.org/2000/svg";
const CardElementBase = typeof HTMLElement === "undefined" ? class {} : HTMLElement;

function localDateKey(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function monthStart(dateKey) {
  return `${dateKey.slice(0, 7)}-01`;
}

export function buildDailySeries(rows, now, days, timeZone) {
  const today = localDateKey(now, timeZone);
  const firstDay = shiftDateKey(today, 1 - days);
  const firstMonth = monthStart(firstDay);
  const changes = new Map();

  for (const row of rows) {
    if (typeof row.change !== "number" || !Number.isFinite(row.change)) {
      continue;
    }
    changes.set(localDateKey(new Date(row.start), timeZone), row.change);
  }

  const daily = [];
  const cumulativeByDate = new Map();
  let date = firstMonth;
  let activeMonth;
  let total = 0;
  let complete = true;

  while (date <= today) {
    const currentMonth = date.slice(0, 7);
    if (currentMonth !== activeMonth) {
      activeMonth = currentMonth;
      total = 0;
      complete = true;
    }

    const change = changes.get(date);
    if (change === undefined) {
      complete = false;
    } else if (complete) {
      total += change;
    }
    cumulativeByDate.set(date, complete ? total : null);
    date = shiftDateKey(date, 1);
  }

  date = firstDay;
  while (date <= today) {
    daily.push({
      date,
      production: changes.get(date) ?? null,
      cumulative: cumulativeByDate.get(date) ?? null,
    });
    date = shiftDateKey(date, 1);
  }

  return daily;
}

function svgElement(name, attributes = {}, text) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

class SolarProductionCard extends CardElementBase {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = undefined;
    this._hass = undefined;
    this._series = undefined;
    this._error = undefined;
    this._requestId = 0;

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { overflow: hidden; }
        .content { padding: 16px; }
        .heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
        h2 { color: var(--primary-text-color); font-size: 1.15rem; font-weight: 500; margin: 0; }
        .summary { color: var(--primary-text-color); font-size: 1.05rem; font-weight: 500; text-align: right; white-space: nowrap; }
        .summary-label { color: var(--secondary-text-color); display: block; font-size: .75rem; font-weight: 400; }
        .legend { color: var(--secondary-text-color); display: flex; flex-wrap: wrap; font-size: .8rem; gap: 16px; margin: 14px 0 0; }
        .legend-item { align-items: center; display: inline-flex; gap: 7px; }
        .bar-key { background: var(--info-color, #44739e); border-radius: 2px; height: 10px; width: 10px; }
        .line-key { background: var(--warning-color, #f0b400); border-radius: 2px; height: 3px; width: 16px; }
        svg { display: block; height: auto; overflow: visible; width: 100%; }
        .grid { stroke: var(--divider-color); stroke-width: 1; }
        .axis, .date-label { fill: var(--secondary-text-color); font-family: var(--paper-font-body1_-_font-family, sans-serif); font-size: 11px; }
        .bar { fill: var(--info-color, #44739e); opacity: .8; }
        .line { fill: none; stroke: var(--warning-color, #f0b400); stroke-linecap: round; stroke-linejoin: round; stroke-width: 2.5; }
        .line-point { fill: var(--warning-color, #f0b400); }
        .empty, .error { color: var(--secondary-text-color); margin: 24px 0; text-align: center; }
        .error { color: var(--error-color, #db4437); }
        @media (max-width: 500px) {
          .content { padding: 12px; }
          h2 { font-size: 1rem; }
          .summary { font-size: .95rem; }
          .axis, .date-label { font-size: 10px; }
        }
      </style>
      <ha-card>
        <div class="content">
          <div class="heading">
            <h2></h2>
            <div class="summary"></div>
          </div>
          <div class="message" aria-live="polite"></div>
          <div class="chart"></div>
          <div class="legend"></div>
        </div>
      </ha-card>
    `;
  }

  setConfig(config) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Solar Production Card: configuration must be an object.");
    }
    if (typeof config.entity !== "string" || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(config.entity)) {
      throw new Error("Solar Production Card: set 'entity' to a sensor entity ID.");
    }
    const days = config.days ?? DEFAULT_DAYS;
    if (!Number.isInteger(days) || days < 7 || days > MAX_DAYS) {
      throw new Error(`Solar Production Card: 'days' must be an integer from 7 to ${MAX_DAYS}.`);
    }
    if (config.title !== undefined && typeof config.title !== "string") {
      throw new Error("Solar Production Card: 'title' must be a string.");
    }

    this._config = { ...config, days };
    this._series = undefined;
    this._error = undefined;
    this._loadKey = undefined;
    this._render();
    this._maybeLoad();
  }

  connectedCallback() {
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    this._resizeObserver = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      if (width > 0 && width !== this._chartWidth) {
        this._chartWidth = width;
        this._render();
      }
    });
    this._resizeObserver.observe(this.shadowRoot.querySelector(".chart"));
  }

  disconnectedCallback() {
    this._resizeObserver?.disconnect();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
    this._maybeLoad();
  }

  getCardSize() {
    return 7;
  }

  getGridOptions() {
    return { columns: 12, rows: 7, min_rows: 4 };
  }

  _maybeLoad() {
    if (!this._hass || !this._config || typeof this._hass.callWS !== "function") {
      return;
    }

    const timeZone = this._hass.config?.time_zone || "UTC";
    const now = new Date();
    const currentState = this._hass.states[this._config.entity];
    const loadKey = [
      this._config.entity,
      this._config.days,
      localDateKey(now, timeZone),
      currentState?.last_updated ?? currentState?.state ?? "unavailable",
    ].join("|");
    if (loadKey === this._loadKey) {
      return;
    }

    this._loadKey = loadKey;
    const requestId = ++this._requestId;
    const chartStart = shiftDateKey(localDateKey(now, timeZone), 1 - this._config.days);
    const requestStart = new Date(`${monthStart(chartStart)}T00:00:00Z`);
    requestStart.setUTCDate(requestStart.getUTCDate() - 2);

    this._error = undefined;
    this._render();
    this._hass.callWS({
      type: "recorder/statistics_during_period",
      start_time: requestStart.toISOString(),
      end_time: new Date(now.getTime() + 86400000).toISOString(),
      statistic_ids: [this._config.entity],
      period: "day",
      types: ["change"],
    }).then((result) => {
      if (requestId !== this._requestId) {
        return;
      }
      const rows = result?.[this._config.entity];
      if (!Array.isArray(rows)) {
        throw new Error(`No long-term statistics found for ${this._config.entity}.`);
      }
      this._series = buildDailySeries(rows, now, this._config.days, timeZone);
      this._error = undefined;
      this._render();
    }).catch((error) => {
      if (requestId !== this._requestId) {
        return;
      }
      this._series = undefined;
      this._error = error?.message || String(error);
      this._render();
    });
  }

  _render() {
    if (!this._config) {
      return;
    }

    const title = this.shadowRoot.querySelector("h2");
    const summary = this.shadowRoot.querySelector(".summary");
    const message = this.shadowRoot.querySelector(".message");
    const chart = this.shadowRoot.querySelector(".chart");
    const legend = this.shadowRoot.querySelector(".legend");
    const entity = this._hass?.states[this._config.entity];
    const unit = this._config.unit || entity?.attributes?.unit_of_measurement || "kWh";
    const language = this._hass?.locale?.language || navigator.language;
    const numberFormat = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });

    title.textContent = this._config.title || "Solar production";
    summary.replaceChildren();
    chart.replaceChildren();
    legend.replaceChildren();
    message.className = "message";
    message.textContent = "";

    if (this._error) {
      message.classList.add("error");
      message.textContent = `Unable to load energy statistics: ${this._error}`;
      summary.textContent = "";
      return;
    }
    if (!this._series) {
      message.classList.add("empty");
      message.textContent = "Loading solar production statistics…";
      summary.textContent = "";
      return;
    }

    const timeZone = this._hass?.config?.time_zone || "UTC";
    const currentMonth = localDateKey(new Date(), timeZone).slice(0, 7);
    const latestTotal = [...this._series].reverse().find(
      (point) => point.date.startsWith(currentMonth) && point.cumulative !== null,
    )?.cumulative;
    if (latestTotal !== undefined) {
      const month = new Intl.DateTimeFormat(language, {
        month: "long",
        timeZone,
      }).format(new Date());
      const value = document.createElement("span");
      value.textContent = `${numberFormat.format(latestTotal)} ${unit}`;
      const label = document.createElement("span");
      label.className = "summary-label";
      label.textContent = `${month} to date`;
      summary.append(value, label);
    }

    if (!this._series.some((point) => point.production !== null)) {
      message.classList.add("empty");
      message.textContent = "No daily statistics are available for this period.";
      return;
    }

    chart.append(this._createChart(numberFormat, unit, language));
    legend.append(
      this._legendItem("bar-key", "Daily production"),
      this._legendItem("line-key", "Month-to-date"),
    );
  }

  _legendItem(className, label) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const marker = document.createElement("span");
    marker.className = className;
    marker.setAttribute("aria-hidden", "true");
    item.append(marker, document.createTextNode(label));
    return item;
  }

  _createChart(numberFormat, unit, language) {
    const width = this._chartWidth || 900;
    const height = 300;
    const margin = { top: 30, right: 58, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const maxDaily = Math.max(0, ...this._series.map((point) => point.production ?? 0));
    const maxCumulative = Math.max(0, ...this._series.map((point) => point.cumulative ?? 0));
    const dailyTop = maxDaily > 0 ? maxDaily * 1.12 : 1;
    const cumulativeTop = maxCumulative > 0 ? maxCumulative * 1.12 : 1;
    const step = plotWidth / this._series.length;
    const svg = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Daily solar production in ${unit} with month-to-date cumulative production`,
    });
    const baseline = margin.top + plotHeight;
    const tickCount = 4;

    svg.append(
      svgElement("text", {
        class: "axis",
        x: margin.left,
        y: 14,
        "text-anchor": "start",
      }, `Daily (${unit})`),
      svgElement("text", {
        class: "axis",
        x: width - margin.right,
        y: 14,
        "text-anchor": "end",
      }, `Month-to-date (${unit})`),
    );

    for (let tick = 0; tick <= tickCount; tick += 1) {
      const ratio = tick / tickCount;
      const y = baseline - ratio * plotHeight;
      const leftValue = dailyTop * ratio;
      const rightValue = cumulativeTop * ratio;
      svg.append(
        svgElement("line", { class: "grid", x1: margin.left, x2: width - margin.right, y1: y, y2: y }),
        svgElement("text", { class: "axis", x: margin.left - 8, y: y + 4, "text-anchor": "end" }, numberFormat.format(leftValue)),
        svgElement("text", { class: "axis", x: width - margin.right + 8, y: y + 4, "text-anchor": "start" }, numberFormat.format(rightValue)),
      );
    }
    this._series.forEach((point, index) => {
      const center = margin.left + step * (index + 0.5);
      if (point.production !== null) {
        const barHeight = (point.production / dailyTop) * plotHeight;
        const bar = svgElement("rect", {
          class: "bar",
          x: center - Math.max(1, step * 0.34),
          y: baseline - barHeight,
          width: Math.max(2, step * 0.68),
          height: Math.max(0, barHeight),
          rx: 2,
        });
        const dateLabel = new Intl.DateTimeFormat(language, {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${point.date}T12:00:00Z`));
        bar.append(svgElement("title", {}, `${dateLabel}: ${numberFormat.format(point.production)} ${unit}`));
        svg.append(bar);
      }

      if (index % 6 === 0 || (
        index === this._series.length - 1 && index % 6 >= 3
      )) {
        const labelDate = new Intl.DateTimeFormat(language, {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${point.date}T12:00:00Z`));
        svg.append(svgElement("text", {
          class: "date-label",
          x: center,
          y: height - 14,
          "text-anchor": "middle",
        }, labelDate));
      }
    });

    let pathData = "";
    let previousMonth;
    this._series.forEach((point, index) => {
      if (point.cumulative === null) {
        previousMonth = undefined;
        return;
      }
      const center = margin.left + step * (index + 0.5);
      const y = baseline - (point.cumulative / cumulativeTop) * plotHeight;
      const month = point.date.slice(0, 7);
      pathData += `${previousMonth === month ? "L" : "M"} ${center} ${y} `;
      previousMonth = month;
      svg.append(svgElement("circle", {
        class: "line-point",
        cx: center,
        cy: y,
        r: 2.5,
      }));
    });
    if (pathData) {
      svg.append(svgElement("path", { class: "line", d: pathData }));
    }

    return svg;
  }
}

if (typeof customElements !== "undefined" && !customElements.get("solar-production-card")) {
  customElements.define("solar-production-card", SolarProductionCard);
}

if (typeof window !== "undefined") {
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "solar-production-card",
    name: "Solar Production Card",
    description: "Daily solar energy bars with a month-to-date cumulative line.",
    preview: true,
  });
}
