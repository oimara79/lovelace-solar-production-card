const DEFAULT_MONTHS_TO_SHOW = 24;
const MAX_MONTHS_TO_SHOW = 120;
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

function shiftMonthKey(monthKey, months) {
  const [year, month] = monthKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function daysInMonth(monthKey) {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function buildMonthOptions(now, timeZone, count = DEFAULT_MONTHS_TO_SHOW) {
  const currentMonth = localDateKey(now, timeZone).slice(0, 7);
  return Array.from({ length: count }, (_, index) => shiftMonthKey(currentMonth, -index));
}

export function resolveDisplayedMonth(currentMonth, selectedMonth, showMonthPicker) {
  return showMonthPicker && selectedMonth ? selectedMonth : currentMonth;
}

export function buildMonthlySeries(rows, monthKey, timeZone, monthlyTarget, now = new Date()) {
  const changes = new Map();
  const today = localDateKey(now, timeZone);
  const currentMonth = today.slice(0, 7);
  const dayCount = daysInMonth(monthKey);

  for (const row of rows) {
    if (typeof row.change !== "number" || !Number.isFinite(row.change)) {
      continue;
    }
    changes.set(localDateKey(new Date(row.start), timeZone), row.change);
  }

  const daily = [];
  let total = 0;
  let complete = true;

  for (let day = 1; day <= dayCount; day += 1) {
    const date = `${monthKey}-${String(day).padStart(2, "0")}`;
    const change = changes.get(date);
    const isFutureDate = monthKey === currentMonth && date > today;
    if (change === undefined && !isFutureDate) {
      complete = false;
    } else if (complete) {
      total += change ?? 0;
    }
    daily.push({
      date,
      production: change ?? null,
      cumulative: change !== undefined && complete ? total : null,
      dailyNeeded: monthlyTarget === undefined ? null : monthlyTarget / dayCount,
      targetPace: monthlyTarget === undefined ? null : monthlyTarget * day / dayCount,
    });
  }

  return daily;
}

export function calculateTargetPerformance(series, selectedMonth, today, monthlyTarget) {
  if (monthlyTarget === undefined) {
    return null;
  }

  const isCurrentMonth = selectedMonth === today.slice(0, 7);
  const actualPoint = isCurrentMonth
    ? series.find((point) => point.date === today)
    : series.at(-1);
  if (actualPoint?.cumulative === null || actualPoint?.cumulative === undefined) {
    return null;
  }

  const expected = isCurrentMonth ? actualPoint.targetPace : monthlyTarget;
  if (typeof expected !== "number" || !Number.isFinite(expected)) {
    return null;
  }

  const difference = actualPoint.cumulative - expected;
  const normalizedDifference = Math.abs(difference) < 1e-9 ? 0 : difference;
  return {
    difference: normalizedDifference,
    percent: expected === 0 ? null : (normalizedDifference / expected) * 100,
    isCurrentMonth,
  };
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

export function validateMonthlyTargets(targets) {
  if (targets === undefined) {
    return undefined;
  }
  if (!targets || typeof targets !== "object" || Array.isArray(targets)) {
    throw new Error("Solar Production Card: 'monthly_targets' must map month numbers to energy values.");
  }

  const expectedMonths = Array.from({ length: 12 }, (_, index) =>
    String(index + 1).padStart(2, "0"),
  );
  const missingMonths = expectedMonths.filter((month) =>
    !Object.prototype.hasOwnProperty.call(targets, month),
  );
  const invalidMonths = Object.keys(targets).filter((month) =>
    !expectedMonths.includes(month) ||
    typeof targets[month] !== "number" ||
    !Number.isFinite(targets[month]) ||
    targets[month] < 0,
  );
  if (missingMonths.length > 0 || invalidMonths.length > 0) {
    throw new Error(
      "Solar Production Card: 'monthly_targets' must contain numeric, non-negative values for all month keys \"01\" through \"12\".",
    );
  }
  return { ...targets };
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
    this._selectedMonth = undefined;
    this._monthOptionsKey = undefined;

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { overflow: hidden; }
        .content { padding: 16px; }
        .heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
        h2 { color: var(--primary-text-color); font-size: 1.15rem; font-weight: 500; margin: 0; }
        .summary { color: var(--primary-text-color); font-size: 1.05rem; font-weight: 500; text-align: right; white-space: nowrap; }
        .summary-label { color: var(--secondary-text-color); display: block; font-size: .75rem; font-weight: 400; }
        .performance { color: var(--secondary-text-color); display: block; font-size: .75rem; font-weight: 500; }
        .performance.ahead { color: var(--success-color, #43a047); }
        .performance.behind { color: var(--error-color, #db4437); }
        .toolbar { align-items: center; display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }
        .toolbar[hidden] { display: none; }
        .toolbar label { color: var(--secondary-text-color); font-size: .85rem; }
        select { background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 4px; color: var(--primary-text-color); font: inherit; max-width: 100%; padding: 6px 10px; }
        .legend { color: var(--secondary-text-color); display: flex; flex-wrap: wrap; font-size: .8rem; gap: 16px; margin: 14px 0 0; }
        .legend-item { align-items: center; display: inline-flex; gap: 7px; }
        .bar-key { background: var(--info-color, #44739e); border-radius: 2px; height: 10px; width: 10px; }
        .line-key { background: var(--warning-color, #f0b400); border-radius: 2px; height: 3px; width: 16px; }
        .target-key { border-top: 2px dashed var(--success-color, #43a047); height: 0; width: 18px; }
        .pace-key { border-top: 2px dashed var(--warning-color, #f0b400); height: 0; width: 18px; }
        svg { display: block; height: auto; overflow: visible; width: 100%; }
        .grid { stroke: var(--divider-color); stroke-width: 1; }
        .axis, .date-label { fill: var(--secondary-text-color); font-family: var(--paper-font-body1_-_font-family, sans-serif); font-size: 11px; }
        .bar { fill: var(--info-color, #44739e); opacity: .8; }
        .line { fill: none; stroke: var(--warning-color, #f0b400); stroke-linecap: round; stroke-linejoin: round; stroke-width: 2.5; }
        .target-line { fill: none; stroke: var(--success-color, #43a047); stroke-dasharray: 6 4; stroke-width: 2; }
        .pace-line { fill: none; stroke: var(--warning-color, #f0b400); stroke-dasharray: 6 4; stroke-width: 2; }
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
          <div class="toolbar">
            <label for="month-select">Month</label>
            <select id="month-select" aria-label="Choose production month"></select>
          </div>
          <div class="message" aria-live="polite"></div>
          <div class="chart"></div>
          <div class="legend"></div>
        </div>
      </ha-card>
    `;

    this.shadowRoot.querySelector("#month-select").addEventListener("change", (event) => {
      if (!this._config?.show_month_picker) {
        return;
      }
      this._selectedMonth = event.target.value;
      this._series = undefined;
      this._error = undefined;
      this._loadKey = undefined;
      this._render();
      this._maybeLoad();
    });
  }

  setConfig(config) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Solar Production Card: configuration must be an object.");
    }
    if (typeof config.entity !== "string" || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(config.entity)) {
      throw new Error("Solar Production Card: set 'entity' to a sensor entity ID.");
    }
    const monthsToShow = config.months_to_show ?? DEFAULT_MONTHS_TO_SHOW;
    if (!Number.isInteger(monthsToShow) || monthsToShow < 1 || monthsToShow > MAX_MONTHS_TO_SHOW) {
      throw new Error(`Solar Production Card: 'months_to_show' must be an integer from 1 to ${MAX_MONTHS_TO_SHOW}.`);
    }
    if (config.title !== undefined && typeof config.title !== "string") {
      throw new Error("Solar Production Card: 'title' must be a string.");
    }
    const showMonthPicker = config.show_month_picker ?? false;
    if (typeof showMonthPicker !== "boolean") {
      throw new Error("Solar Production Card: 'show_month_picker' must be true or false.");
    }
    const monthlyTargets = validateMonthlyTargets(config.monthly_targets);

    this._config = {
      ...config,
      months_to_show: monthsToShow,
      show_month_picker: showMonthPicker,
      monthly_targets: monthlyTargets,
    };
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
    if (!this._hass) {
      this._selectedMonth = undefined;
    }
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
    const currentMonth = localDateKey(now, timeZone).slice(0, 7);
    const monthKey = resolveDisplayedMonth(
      currentMonth,
      this._selectedMonth,
      this._config.show_month_picker,
    );
    const monthlyTarget = this._config.monthly_targets?.[monthKey.slice(5, 7)];
    const loadKey = [
      this._config.entity,
      monthKey,
      monthlyTarget ?? "",
      timeZone,
      monthKey === currentMonth
        ? currentState?.last_updated ?? currentState?.state ?? "unavailable"
        : "",
    ].join("|");
    if (loadKey === this._loadKey) {
      return;
    }

    this._loadKey = loadKey;
    const requestId = ++this._requestId;
    const [year, month] = monthKey.split("-").map(Number);
    const requestStart = new Date(Date.UTC(year, month - 1, 1) - 2 * 86400000);
    const requestEnd = new Date(Date.UTC(year, month, 3));

    this._error = undefined;
    this._render();
    this._hass.callWS({
      type: "recorder/statistics_during_period",
      start_time: requestStart.toISOString(),
      end_time: requestEnd.toISOString(),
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
      this._series = buildMonthlySeries(rows, monthKey, timeZone, monthlyTarget, now);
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
    const monthSelector = this.shadowRoot.querySelector("#month-select");
    const monthToolbar = this.shadowRoot.querySelector(".toolbar");
    const entity = this._hass?.states[this._config.entity];
    const unit = this._config.unit || entity?.attributes?.unit_of_measurement || "kWh";
    const language = this._hass?.locale?.language || navigator.language;
    const timeZone = this._hass?.config?.time_zone || "UTC";
    const currentMonth = localDateKey(new Date(), timeZone).slice(0, 7);
    monthToolbar.hidden = !this._config.show_month_picker;
    const monthOptions = this._config.show_month_picker
      ? buildMonthOptions(new Date(), timeZone, this._config.months_to_show)
      : [currentMonth];
    const monthOptionsKey = `${language}|${monthOptions.join("|")}`;
    if (!this._config.show_month_picker) {
      this._selectedMonth = currentMonth;
    } else if (!this._selectedMonth || !monthOptions.includes(this._selectedMonth)) {
      this._selectedMonth = monthOptions[0];
    }
    if (this._monthOptionsKey !== monthOptionsKey) {
      monthSelector.replaceChildren(...monthOptions.map((monthKey) => {
        const [year, month] = monthKey.split("-").map(Number);
        const option = document.createElement("option");
        option.value = monthKey;
        option.textContent = new Intl.DateTimeFormat(language, {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(Date.UTC(year, month - 1, 1, 12)));
        return option;
      }));
      this._monthOptionsKey = monthOptionsKey;
    }
    monthSelector.value = this._selectedMonth;
    const monthlyTarget = this._config.monthly_targets?.[this._selectedMonth.slice(5, 7)];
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

    const today = localDateKey(new Date(), timeZone);
    const isCurrentMonth = this._selectedMonth === today.slice(0, 7);
    const actualPoint = isCurrentMonth
      ? this._series.find((point) => point.date === today)
      : this._series.at(-1);
    const [year, month] = this._selectedMonth.split("-").map(Number);
    const monthLabel = new Intl.DateTimeFormat(language, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month - 1, 1, 12)));
    const value = document.createElement("span");
    value.textContent = actualPoint?.cumulative === null || actualPoint?.cumulative === undefined
      ? "—"
      : `${numberFormat.format(actualPoint.cumulative)} ${unit}`;
    const label = document.createElement("span");
    label.className = "summary-label";
    const periodLabel = isCurrentMonth ? `${monthLabel} to date` : `${monthLabel} total`;
    const targetLabel = monthlyTarget === undefined
      ? ""
      : ` - target ${numberFormat.format(monthlyTarget)} ${unit}`;
    label.textContent = `${periodLabel}${targetLabel}`;
    summary.append(value, label);

    if (monthlyTarget !== undefined) {
      const signedNumberFormat = new Intl.NumberFormat(language, {
        maximumFractionDigits: 1,
        signDisplay: "always",
      });
      const performanceResult = calculateTargetPerformance(
        this._series,
        this._selectedMonth,
        today,
        monthlyTarget,
      );
      const performance = document.createElement("span");
      performance.className = "performance";
      if (performanceResult) {
        const { difference, percent, isCurrentMonth: current } = performanceResult;
        const status = difference === 0
          ? current ? "On pace" : "Target met"
          : difference > 0
            ? current ? "Ahead of pace" : "Over target"
            : current ? "Behind pace" : "Under target";
        performance.classList.add(
          difference === 0 ? "on-target" : difference > 0 ? "ahead" : "behind",
        );
        const percentText = percent === null
          ? ""
          : ` (${signedNumberFormat.format(percent)}%)`;
        performance.textContent = `${status}: ${signedNumberFormat.format(difference)} ${unit}${percentText}`;
      } else {
        performance.textContent = "Comparison unavailable (statistics incomplete)";
      }
      summary.append(performance);
    }

    if (!this._series.some((point) => point.production !== null)) {
      message.classList.add("empty");
      message.textContent = "No daily statistics are available for this period.";
      return;
    }

    chart.append(this._createChart(numberFormat, unit, language, monthlyTarget));
    legend.append(
      this._legendItem("bar-key", "Daily production"),
    );
    if (monthlyTarget !== undefined) {
      legend.append(
        this._legendItem("target-key", "Daily yield needed"),
        this._legendItem("line-key", "Cumulative actual"),
        this._legendItem("pace-key", "Monthly target pace"),
      );
    } else {
      legend.append(this._legendItem("line-key", "Cumulative energy"));
    }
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

  _createChart(numberFormat, unit, language, monthlyTarget) {
    const width = this._chartWidth || 900;
    const height = 300;
    const margin = { top: 30, right: 58, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const maxDaily = Math.max(
      0,
      ...this._series.flatMap((point) => [point.production ?? 0, point.dailyNeeded ?? 0]),
    );
    const maxCumulative = Math.max(
      0,
      ...this._series.flatMap((point) => [point.cumulative ?? 0, point.targetPace ?? 0]),
    );
    const dailyTop = maxDaily > 0 ? maxDaily * 1.12 : 1;
    const cumulativeTop = maxCumulative > 0 ? maxCumulative * 1.12 : 1;
    const step = plotWidth / this._series.length;
    const svg = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Daily solar production in ${unit} with cumulative monthly production`,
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
      }, `Cumulative (${unit})`),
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
    const dateLabelIndexes = new Set(
      Array.from({ length: 6 }, (_, index) => Math.round(index * (this._series.length - 1) / 5)),
    );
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

      if (dateLabelIndexes.has(index)) {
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

    const drawLine = (field, scaleTop, className) => {
      let pathData = "";
      let drawing = false;
      this._series.forEach((point, index) => {
        const value = point[field];
        if (value === null || value === undefined) {
          drawing = false;
          return;
        }
        const center = margin.left + step * (index + 0.5);
        const y = baseline - (value / scaleTop) * plotHeight;
        pathData += `${drawing ? "L" : "M"} ${center} ${y} `;
        drawing = true;
        if (field === "cumulative") {
          svg.append(svgElement("circle", {
            class: "line-point",
            cx: center,
            cy: y,
            r: 2.5,
          }));
        }
      });
      if (pathData) {
        svg.append(svgElement("path", { class: className, d: pathData }));
      }
    };

    if (monthlyTarget !== undefined) {
      drawLine("dailyNeeded", dailyTop, "target-line");
      drawLine("targetPace", cumulativeTop, "pace-line");
    }
    drawLine("cumulative", cumulativeTop, "line");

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
    description: "Daily and cumulative solar energy for a selectable calendar month.",
    preview: true,
  });
}
