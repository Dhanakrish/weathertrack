import { useEffect, useMemo, useState } from 'react'
import {
  ACTIVITIES,
  PRESET_CITIES,
  analyzePressure,
  fetchCityWeather,
  findBestWindow,
  mapStopToHour,
  scoreHour,
  searchCities,
  verdictFor,
  weatherCodeToLabel,
} from './weatherService'
import './App.css'

const DEFAULT_STOPS = [
  { id: 'morning', time: '08:30', place: 'Home -> Office' },
  { id: 'midday', time: '13:00', place: 'Lunch Walk' },
  { id: 'evening', time: '18:30', place: 'Gym -> Home' },
]

function readStoredNumber(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : fallback
  } catch {
    return fallback
  }
}

function readStoredJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function uvCategory(uv) {
  if (uv >= 8) return 'Very High'
  if (uv >= 6) return 'High'
  if (uv >= 3) return 'Moderate'
  return 'Low'
}

function formatTemp(celsius, unit) {
  if (unit === 'F') return `${Math.round((celsius * 9) / 5 + 32)}°F`
  return `${Math.round(celsius)}°C`
}

function formatWind(kmh, unit) {
  if (unit === 'F') return `${Math.round(kmh * 0.621371)} mph`
  return `${Math.round(kmh)} km/h`
}

function toneCssVar(tone) {
  if (tone === 'error') return 'var(--error)'
  if (tone === 'warning') return 'var(--warning)'
  return 'var(--success)'
}

function PressureSparkline({ hours, tone }) {
  const vals = hours.map((h) => h.pressure)
  if (vals.length < 2) return null

  const minV = Math.min(...vals) - 1
  const maxV = Math.max(...vals) + 1
  const span = Math.max(1, maxV - minV)

  const w = 420
  const h = 120
  const padL = 44
  const padR = 12
  const padT = 14
  const padB = 24
  const plotW = w - padL - padR
  const plotH = h - padT - padB

  const pts = vals.map((v, i) => {
    const x = padL + (i / (vals.length - 1)) * plotW
    const y = padT + ((maxV - v) / span) * plotH
    return [x, y]
  })

  const linePath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`)
    .join(' ')
  const areaPath = `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${padT + plotH} L${pts[0][0].toFixed(1)},${padT + plotH} Z`
  const color = toneCssVar(tone)

  const midLabel = hours[Math.floor(hours.length / 2)]?.label ?? ''
  const endLabel = hours[hours.length - 1]?.label ?? ''

  return (
    <div className="wt-svg-wrap">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="wt-svg"
        role="img"
        aria-label="24-hour barometric pressure trend"
      >
        <defs>
          <linearGradient id="wtPressureGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padL}
          y1={padT}
          x2={w - padR}
          y2={padT}
          stroke="var(--border)"
          strokeDasharray="3 3"
        />
        <line
          x1={padL}
          y1={padT + plotH}
          x2={w - padR}
          y2={padT + plotH}
          stroke="var(--border)"
        />
        <text x="4" y={padT + 4} fill="var(--muted)" fontSize="12">
          {Math.round(maxV)}
        </text>
        <text x="4" y={padT + plotH} fill="var(--muted)" fontSize="12">
          {Math.round(minV)}
        </text>
        <text x={padL} y={h - 4} fill="var(--muted)" fontSize="12">
          {hours[0]?.label ?? ''}
        </text>
        <text x={padL + plotW / 2 - 18} y={h - 4} fill="var(--muted)" fontSize="12">
          {midLabel}
        </text>
        <text x={w - padR - 36} y={h - 4} fill="var(--muted)" fontSize="12">
          {endLabel}
        </text>
        <path d={areaPath} fill="url(#wtPressureGrad)" />
        <path
          d={linePath}
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  )
}

function App() {
  const [city, setCity] = useState(() =>
    readStoredJson('weathertrack_city', PRESET_CITIES[0]),
  )
  const [unit, setUnit] = useState(() => {
    try {
      return localStorage.getItem('weathertrack_unit') === 'F' ? 'F' : 'C'
    } catch {
      return 'C'
    }
  })
  const [theme, setTheme] = useState('auto')
  const [comfortOffset, setComfortOffset] = useState(() =>
    readStoredNumber('weathertrack_comfort_offset', 0),
  )
  const [activity, setActivity] = useState('run')
  const [selectedHourIdx, setSelectedHourIdx] = useState(0)
  const [stops, setStops] = useState(() =>
    readStoredJson('weathertrack_stops', DEFAULT_STOPS),
  )

  const [weather, setWeather] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    if (theme === 'auto') {
      delete document.documentElement.dataset.theme
    } else {
      document.documentElement.dataset.theme = theme
    }
  }, [theme])

  useEffect(() => {
    try {
      localStorage.setItem('weathertrack_city', JSON.stringify(city))
    } catch {
      // ignore storage failures
    }
  }, [city])

  useEffect(() => {
    try {
      localStorage.setItem('weathertrack_unit', unit)
    } catch {
      // ignore storage failures
    }
  }, [unit])

  useEffect(() => {
    try {
      localStorage.setItem('weathertrack_comfort_offset', String(comfortOffset))
    } catch {
      // ignore storage failures
    }
  }, [comfortOffset])

  useEffect(() => {
    try {
      localStorage.setItem('weathertrack_stops', JSON.stringify(stops))
    } catch {
      // ignore storage failures
    }
  }, [stops])

  useEffect(() => {
    const controller = new AbortController()

    fetchCityWeather(city, controller.signal)
      .then((data) => {
        setWeather(data)
        setError('')
        setLoading(false)
      })
      .catch((err) => {
        if (err.name === 'AbortError') return
        setError(err.message || 'Unable to load weather right now.')
        setLoading(false)
      })

    return () => controller.abort()
  }, [city])

  useEffect(() => {
    const trimmed = searchQuery.trim()
    if (trimmed.length < 2) {
      return undefined
    }

    const controller = new AbortController()
    const timer = setTimeout(() => {
      setSearching(true)
      searchCities(trimmed, controller.signal)
        .then((results) => {
          setSearchResults(results)
          setSearching(false)
        })
        .catch((err) => {
          if (err.name === 'AbortError') return
          setSearchResults([])
          setSearching(false)
        })
    }, 300)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [searchQuery])

  const hours = useMemo(() => weather?.hours ?? [], [weather])

  const scores = useMemo(
    () => hours.map((h) => scoreHour(h, activity, comfortOffset)),
    [hours, activity, comfortOffset],
  )

  const best = useMemo(() => findBestWindow(hours, scores), [hours, scores])
  const pressureInfo = useMemo(() => analyzePressure(hours), [hours])

  const safeHourIdx =
    hours.length > 0 && selectedHourIdx < hours.length ? selectedHourIdx : best.start

  const selectedHour = hours[safeHourIdx] ?? null
  const selectedScore = scores[safeHourIdx] ?? 0
  const selectedVerdict = verdictFor(selectedScore)
  const bestVerdict = verdictFor(best.avg)

  const mappedStops = useMemo(
    () =>
      stops.map((stop) => ({
        ...stop,
        hour: mapStopToHour(stop.time, hours),
      })),
    [stops, hours],
  )

  const routeTip = useMemo(() => {
    const valid = mappedStops.filter((s) => s.hour)
    if (!valid.length) return 'Add stop times above to preview your day.'
    const maxRainStop = valid.reduce((prev, cur) =>
      cur.hour.rain > prev.hour.rain ? cur : prev,
    )
    const minTemp = Math.min(...valid.map((s) => s.hour.temp))
    const maxTemp = Math.max(...valid.map((s) => s.hour.temp))

    if (maxRainStop.hour.rain >= 45) {
      return `Carry rain protection around ${maxRainStop.time} (${maxRainStop.place}: ${maxRainStop.hour.rain}% rain chance).`
    }
    if (maxTemp - minTemp >= 7) {
      return `Large ${Math.round(maxTemp - minTemp)}°C swing across your stops — dress in removable layers.`
    }
    return 'Low rain risk across your stops — light everyday wear fits well.'
  }, [mappedStops])

  function handleSelectCity(nextCity) {
    setLoading(true)
    setError('')
    setCity(nextCity)
    setSearchQuery('')
    setSearchResults([])
    setSelectedHourIdx(0)
  }

  function handleSearchSubmit(e) {
    e.preventDefault()
    if (searchResults.length > 0) {
      handleSelectCity(searchResults[0])
    }
  }

  function handleUseMyLocation() {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.')
      return
    }
    setLoading(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handleSelectCity({
          id: 'my-location',
          name: 'Current Location',
          admin1: '',
          country: `${pos.coords.latitude.toFixed(2)}, ${pos.coords.longitude.toFixed(2)}`,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        })
      },
      () => {
        setLoading(false)
        setError('Location permission denied. Search for any city instead.')
      },
    )
  }

  function handleComfortAdjust(direction) {
    if (direction === 0) {
      setComfortOffset(0)
      return
    }
    setComfortOffset((prev) => Math.max(-4, Math.min(4, prev - direction * 2)))
  }

  function handleStopChange(id, field, value) {
    setStops((prev) =>
      prev.map((stop) => (stop.id === id ? { ...stop, [field]: value } : stop)),
    )
  }

  function cycleTheme() {
    setTheme((prev) => (prev === 'auto' ? 'dark' : prev === 'dark' ? 'light' : 'auto'))
  }

  const bestStartLabel = hours[best.start]?.label ?? '--:--'
  const bestEndHour = hours[best.end]
    ? `${String((hours[best.end].hourNum + 1) % 24).padStart(2, '0')}:00`
    : '--:--'
  const midIdx = Math.floor((best.start + best.end) / 2)
  const midHour = hours[midIdx]

  const personalFeelsC = weather
    ? weather.current.apparent - comfortOffset * 0.8
    : 0
  const idealTempC = 22 + comfortOffset

  return (
    <div className="wt-shell">
      <header className="wt-header">
        <div>
          <div className="wt-brand-row">
            <span className="wt-badge">Live · Open-Meteo</span>
            <span className="wt-muted">India &amp; Global Coverage</span>
          </div>
          <h1 className="wt-title">WeatherTrack · Best-Window &amp; Comfort Engine</h1>
        </div>

        <div className="wt-controls">
          <div className="wt-search-wrap">
            <form className="wt-search-form" onSubmit={handleSearchSubmit}>
              <input
                type="search"
                className="wt-input"
                placeholder="Search any city or town (e.g. Pune, Kochi)..."
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value
                  setSearchQuery(val)
                  if (val.trim().length < 2) setSearchResults([])
                }}
                aria-label="Search city"
              />
            </form>

            {searchQuery.trim().length >= 2 && (searching || searchResults.length > 0) && (
              <div className="wt-search-results">
                {searching && searchResults.length === 0 ? (
                  <div className="wt-search-item wt-muted">Searching locations...</div>
                ) : (
                  searchResults.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      className="wt-search-item"
                      onClick={() => handleSelectCity(res)}
                    >
                      <span>
                        <strong>{res.name}</strong>
                        {res.admin1 ? `, ${res.admin1}` : ''}
                      </span>
                      <span className="wt-muted">{res.country}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <button type="button" className="wt-btn" onClick={handleUseMyLocation}>
            Use My Location
          </button>
          <button
            type="button"
            className="wt-btn"
            onClick={() => setUnit((u) => (u === 'C' ? 'F' : 'C'))}
          >
            {unit === 'C' ? '°C / km/h' : '°F / mph'}
          </button>
          <button type="button" className="wt-btn" onClick={cycleTheme}>
            Theme: {theme}
          </button>
        </div>
      </header>

      {/* Preset Quick Cities */}
      <main className="wt-main">
        <div className="wt-city-strip" aria-label="Quick city presets">
        {PRESET_CITIES.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`wt-pill ${city.id === preset.id ? 'is-active' : ''}`}
            onClick={() => handleSelectCity(preset)}
          >
            {preset.name}
          </button>
        ))}
      </div>

      {error && <div className="wt-alert">{error}</div>}

      {/* Row 1: Current Weather + Personal Comfort Calibration */}
      <section className="wt-grid-12">
        <div className="wt-card wt-col-7">
          <div className="wt-row-between">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="wt-city-title">{city.name}</h2>
                <span className="wt-badge">
                  {loading ? 'Loading...' : weather?.current.condition ?? '—'}
                </span>
              </div>
              <div className="wt-muted" style={{ marginTop: 4 }}>
                {[city.admin1, city.country].filter(Boolean).join(', ')}
                {weather ? ` · Elevation ${weather.elevation}m · Local ${weather.current.time}` : ''}
              </div>
            </div>

            <div>
              <div className="wt-temp-hero">
                {weather ? formatTemp(weather.current.temp, unit) : '--'}
              </div>
              <div className="wt-muted" style={{ textAlign: 'right' }}>
                {weather ? `Feels like ${formatTemp(personalFeelsC, unit)} for you` : 'Fetching...'}
              </div>
            </div>
          </div>

          <div className="wt-stats-grid">
            <div className="wt-stat-box">
              <div className="wt-muted">Humidity</div>
              <div className="wt-stat-val">
                {weather ? `${Math.round(weather.current.humidity)}%` : '--'}
              </div>
            </div>
            <div className="wt-stat-box">
              <div className="wt-muted">Wind</div>
              <div className="wt-stat-val">
                {weather ? formatWind(weather.current.wind, unit) : '--'}
              </div>
            </div>
            <div className="wt-stat-box">
              <div className="wt-muted">Cloud Cover</div>
              <div className="wt-stat-val">
                {weather ? `${Math.round(weather.current.clouds)}%` : '--'}
              </div>
            </div>
            <div className="wt-stat-box">
              <div className="wt-muted">Peak UV (24h)</div>
              <div className="wt-stat-val">
                {weather
                  ? `${weather.current.peakUv.toFixed(1)} (${uvCategory(weather.current.peakUv)})`
                  : '--'}
              </div>
            </div>
          </div>
        </div>

        <div className="wt-card wt-col-5" style={{ justifyContent: 'space-between' }}>
          <div>
            <div className="wt-row-between">
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 650 }}>
                Personal Comfort Calibration
              </h2>
              <span className="wt-badge wt-mono">Ideal: {formatTemp(idealTempC, unit)}</span>
            </div>
            <p className="wt-muted" style={{ margin: '6px 0 0' }}>
              Tune how today feels so WeatherTrack adapts activity windows to your body.
            </p>
          </div>

          <div className="wt-feel-grid">
            <button
              type="button"
              className={`wt-feel-btn ${comfortOffset > 0 ? 'is-active' : ''}`}
              onClick={() => handleComfortAdjust(-1)}
            >
              Too Cold
            </button>
            <button
              type="button"
              className={`wt-feel-btn ${comfortOffset === 0 ? 'is-active' : ''}`}
              onClick={() => handleComfortAdjust(0)}
            >
              Just Right
            </button>
            <button
              type="button"
              className={`wt-feel-btn ${comfortOffset < 0 ? 'is-active' : ''}`}
              onClick={() => handleComfortAdjust(1)}
            >
              Too Warm
            </button>
          </div>

          <div className="wt-subbox">
            <span style={{ fontSize: 12 }}>
              {comfortOffset > 0
                ? `Tuned +${comfortOffset}°C warmer: prioritizing sunnier, milder hours.`
                : comfortOffset < 0
                  ? `Tuned ${comfortOffset}°C cooler: prioritizing brisk, breezy hours.`
                  : 'Balanced comfort baseline active (saved automatically).'}
            </span>
          </div>
        </div>
      </section>

      {/* Row 2: Best Window Finder */}
      <section className="wt-card">
        <div className="wt-row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>
              Best Window Finder (Next 24 Hours)
            </h2>
            <p className="wt-muted" style={{ margin: '3px 0 0' }}>
              Pick an activity to score every upcoming hour and find the best continuous slot.
            </p>
          </div>

          <div className="wt-city-strip">
            {ACTIVITIES.map((act) => (
              <button
                key={act.id}
                type="button"
                className={`wt-pill ${activity === act.id ? 'is-active' : ''}`}
                onClick={() => {
                  setActivity(act.id)
                  setSelectedHourIdx(0)
                }}
              >
                {act.label}
              </button>
            ))}
          </div>
        </div>

        <div className="wt-grid-12">
          <div className="wt-subbox wt-col-8">
            <div className="wt-row-between">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  className="wt-dot"
                  style={{ background: toneCssVar(bestVerdict.tone), marginRight: 0 }}
                />
                <span className="wt-muted" style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Recommended Window
                </span>
              </div>
              <span
                className="wt-badge wt-mono"
                style={{
                  color: toneCssVar(bestVerdict.tone),
                  background: `color-mix(in srgb, ${toneCssVar(bestVerdict.tone)} 15%, transparent)`,
                  borderColor: 'transparent',
                }}
              >
                Score {best.avg} / 100 · {bestVerdict.label}
              </span>
            </div>

            <div style={{ fontSize: 19, fontWeight: 650 }}>
              {best.start === best.end
                ? `Peak Hour: ${bestStartLabel}`
                : `Best Window: ${bestStartLabel} – ${bestEndHour}`}
            </div>

            <div className="wt-muted">
              {midHour
                ? `${midHour.rain}% rain chance, ${formatWind(midHour.wind, unit)} wind, ${midHour.clouds}% clouds, and ${formatTemp(midHour.temp, unit)}.`
                : 'Waiting for hourly forecast...'}
            </div>
          </div>

          <div className="wt-subbox wt-col-4">
            <div className="wt-row-between">
              <span className="wt-muted">Inspected Hour</span>
              <span
                className="wt-badge"
                style={{
                  color: toneCssVar(selectedVerdict.tone),
                  background: `color-mix(in srgb, ${toneCssVar(selectedVerdict.tone)} 15%, transparent)`,
                  borderColor: 'transparent',
                }}
              >
                {selectedVerdict.label}
              </span>
            </div>

            <div className="wt-row-between" style={{ alignItems: 'baseline' }}>
              <span className="wt-mono" style={{ fontSize: 17, fontWeight: 650 }}>
                {selectedHour ? selectedHour.label : '--:--'}
              </span>
              <span className="wt-mono" style={{ fontSize: 14 }}>
                {selectedScore}/100
              </span>
            </div>

            <div className="wt-muted wt-mono">
              {selectedHour
                ? `${formatTemp(selectedHour.temp, unit)} · Rain ${selectedHour.rain}% · Wind ${formatWind(selectedHour.wind, unit)}`
                : 'Select an hour bar below'}
            </div>
          </div>
        </div>

        <div className="wt-legend">
          <span>Click any hour bar to inspect exact conditions</span>
          <div className="wt-legend-items">
            <span>
              <span className="wt-dot" style={{ background: 'var(--success)' }} />
              Go (75+)
            </span>
            <span>
              <span className="wt-dot" style={{ background: 'var(--warning)' }} />
              Caution (50–74)
            </span>
            <span>
              <span className="wt-dot" style={{ background: 'var(--error)' }} />
              Skip (&lt;50)
            </span>
          </div>
        </div>

        <div className="wt-bars-scroll">
          <div className="wt-bars">
            {hours.map((hr, i) => {
              const sc = scores[i] ?? 0
              const v = verdictFor(sc)
              const isSel = i === safeHourIdx
              const inBest = i >= best.start && i <= best.end
              return (
                <button
                  key={hr.iso}
                  type="button"
                  className="wt-bar-btn"
                  onClick={() => setSelectedHourIdx(i)}
                  title={`${hr.label}: ${sc}/100 (${formatTemp(hr.temp, unit)}, ${hr.rain}% rain)`}
                >
                  <div className="wt-bar-track">
                    <div
                      className={`wt-bar-fill ${isSel ? 'is-selected' : ''}`}
                      style={{
                        height: `${Math.max(14, sc)}%`,
                        background: toneCssVar(v.tone),
                        opacity: isSel || inBest ? 1 : 0.62,
                      }}
                    />
                  </div>
                  <span className={`wt-bar-hour ${isSel ? 'is-selected' : ''}`}>
                    {i % 2 === 0 || isSel ? hr.label.slice(0, 2) : '·'}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* Row 3: Barometric Pressure Alert + Time-Shifted "My Day" Route */}
      <section className="wt-grid-12">
        <div className="wt-card wt-col-6">
          <div className="wt-row-between">
            <div>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 650 }}>
                Barometric Pressure &amp; Sensitivity Alert
              </h2>
              <p className="wt-muted" style={{ margin: '3px 0 0' }}>
                Tracks 6-hour pressure drops linked to headaches &amp; fatigue.
              </p>
            </div>
            <span
              className="wt-badge"
              style={{
                color: toneCssVar(pressureInfo.tone),
                background: `color-mix(in srgb, ${toneCssVar(pressureInfo.tone)} 15%, transparent)`,
                borderColor: 'transparent',
              }}
            >
              {pressureInfo.risk}
            </span>
          </div>

          <PressureSparkline hours={hours} tone={pressureInfo.tone} />

          <div
            className="wt-row-between"
            style={{ paddingTop: 10, borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}
          >
            <span className="wt-mono" style={{ fontSize: 12, fontWeight: 600 }}>
              {pressureInfo.summary}
            </span>
            <span className="wt-muted">{pressureInfo.advice}</span>
          </div>
        </div>

        <div className="wt-card wt-col-6">
          <div className="wt-row-between">
            <div>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 650 }}>
                Time-Shifted &ldquo;My Day&rdquo; Weather Track
              </h2>
              <p className="wt-muted" style={{ margin: '3px 0 0' }}>
                Edit times or stop names to match your real schedule.
              </p>
            </div>
            <span className="wt-muted">3 stops</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {mappedStops.map((stop) => {
              const hr = stop.hour
              const rainColor = hr && hr.rain >= 45 ? 'var(--warning)' : 'var(--success)'
              return (
                <div key={stop.id} className="wt-stop-row">
                  <div className="wt-stop-left">
                    <input
                      type="text"
                      className="wt-time-input"
                      value={stop.time}
                      onChange={(e) => handleStopChange(stop.id, 'time', e.target.value)}
                      aria-label={`Time for ${stop.place}`}
                    />
                    <div style={{ minWidth: 0 }}>
                      <input
                        type="text"
                        className="wt-place-input"
                        value={stop.place}
                        onChange={(e) => handleStopChange(stop.id, 'place', e.target.value)}
                        aria-label="Stop label"
                      />
                      <div className="wt-muted" style={{ paddingLeft: 6 }}>
                        {hr ? `${weatherCodeToLabel(hr.code)} · ${hr.label} slot` : 'Loading...'}
                      </div>
                    </div>
                  </div>

                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div className="wt-mono" style={{ fontSize: 13, fontWeight: 650 }}>
                      {hr ? formatTemp(hr.temp, unit) : '--'}
                    </div>
                    <div className="wt-mono" style={{ fontSize: 12, color: rainColor }}>
                      {hr ? `${hr.rain}% rain` : '--'}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="wt-subbox">
            <span style={{ fontSize: 12 }}>
              <strong>Packing tip:</strong> {routeTip}
            </span>
          </div>
        </div>
      </section>
      </main>

      <footer className="wt-footer">
        <span>WeatherTrack · Best-Window &amp; Personal Comfort Engine</span>
        <span>
          Forecast data by{' '}
          <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
            Open-Meteo
          </a>
        </span>
      </footer>
    </div>
  )
}

export default App
