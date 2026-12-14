export const PRESET_CITIES = [
  {
    id: 'bengaluru',
    name: 'Bengaluru',
    admin1: 'Karnataka',
    country: 'India',
    latitude: 12.9716,
    longitude: 77.5946,
  },
  {
    id: 'mumbai',
    name: 'Mumbai',
    admin1: 'Maharashtra',
    country: 'India',
    latitude: 19.076,
    longitude: 72.8777,
  },
  {
    id: 'delhi',
    name: 'New Delhi',
    admin1: 'Delhi',
    country: 'India',
    latitude: 28.6139,
    longitude: 77.209,
  },
  {
    id: 'chennai',
    name: 'Chennai',
    admin1: 'Tamil Nadu',
    country: 'India',
    latitude: 13.0827,
    longitude: 80.2707,
  },
  {
    id: 'london',
    name: 'London',
    admin1: 'England',
    country: 'United Kingdom',
    latitude: 51.5072,
    longitude: -0.1276,
  },
  {
    id: 'tokyo',
    name: 'Tokyo',
    admin1: 'Tokyo',
    country: 'Japan',
    latitude: 35.6762,
    longitude: 139.6503,
  },
]

export const ACTIVITIES = [
  { id: 'run', label: 'Outdoor Run' },
  { id: 'laundry', label: 'Line-Dry Laundry' },
  { id: 'bike', label: 'Bike Commute' },
  { id: 'stargaze', label: 'Stargazing' },
  { id: 'photo', label: 'Golden Hour' },
]

export function weatherCodeToLabel(code) {
  if (code === 0) return 'Clear Sky'
  if (code === 1) return 'Mainly Clear'
  if (code === 2) return 'Partly Cloudy'
  if (code === 3) return 'Overcast'
  if (code === 45 || code === 48) return 'Foggy'
  if (code >= 51 && code <= 57) return 'Drizzle'
  if (code >= 61 && code <= 67) return 'Rain'
  if (code >= 71 && code <= 77) return 'Snow'
  if (code >= 80 && code <= 82) return 'Rain Showers'
  if (code >= 85 && code <= 86) return 'Snow Showers'
  if (code >= 95) return 'Thunderstorm'
  return 'Variable'
}

export async function searchCities(query, signal) {
  const trimmed = query.trim()
  if (trimmed.length < 2) return []

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
  url.searchParams.set('name', trimmed)
  url.searchParams.set('count', '6')
  url.searchParams.set('language', 'en')
  url.searchParams.set('format', 'json')

  const res = await fetch(url.toString(), { signal })
  if (!res.ok) {
    throw new Error(`Location lookup failed (${res.status})`)
  }
  const data = await res.json()
  return (data.results ?? []).map((item) => ({
    id: `${item.id ?? `${item.latitude}-${item.longitude}`}`,
    name: item.name,
    admin1: item.admin1 ?? '',
    country: item.country ?? '',
    latitude: item.latitude,
    longitude: item.longitude,
  }))
}

export async function fetchCityWeather(city, signal) {
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.searchParams.set('latitude', String(city.latitude))
  url.searchParams.set('longitude', String(city.longitude))
  url.searchParams.set(
    'current',
    [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'weather_code',
      'cloud_cover',
      'wind_speed_10m',
      'pressure_msl',
    ].join(','),
  )
  url.searchParams.set(
    'hourly',
    [
      'temperature_2m',
      'precipitation_probability',
      'wind_speed_10m',
      'cloud_cover',
      'pressure_msl',
      'uv_index',
      'weather_code',
    ].join(','),
  )
  url.searchParams.set('forecast_days', '2')
  url.searchParams.set('timezone', 'auto')

  const res = await fetch(url.toString(), { signal })
  if (!res.ok) {
    throw new Error(`Weather fetch failed (${res.status})`)
  }
  const data = await res.json()

  const currentHourPrefix = data.current?.time?.slice(0, 13)
  const times = data.hourly?.time ?? []
  let startIdx = currentHourPrefix
    ? times.findIndex((t) => t.startsWith(currentHourPrefix))
    : 0
  if (startIdx < 0) startIdx = 0

  const endIdx = Math.min(times.length, startIdx + 24)
  const hours = []
  for (let i = startIdx; i < endIdx; i++) {
    const iso = times[i]
    const timeLabel = iso.slice(11, 16)
    hours.push({
      iso,
      hourNum: Number.parseInt(timeLabel.slice(0, 2), 10),
      label: timeLabel,
      temp: data.hourly.temperature_2m[i] ?? 0,
      rain: data.hourly.precipitation_probability?.[i] ?? 0,
      wind: data.hourly.wind_speed_10m?.[i] ?? 0,
      clouds: data.hourly.cloud_cover?.[i] ?? 0,
      pressure: data.hourly.pressure_msl?.[i] ?? 1013,
      uv: data.hourly.uv_index?.[i] ?? 0,
      code: data.hourly.weather_code?.[i] ?? 0,
    })
  }

  const peakUv = hours.reduce((max, h) => Math.max(max, h.uv), 0)

  return {
    city,
    elevation: Math.round(data.elevation ?? 0),
    timezone: data.timezone ?? 'Local',
    current: {
      temp: data.current?.temperature_2m ?? hours[0]?.temp ?? 0,
      apparent: data.current?.apparent_temperature ?? hours[0]?.temp ?? 0,
      humidity: data.current?.relative_humidity_2m ?? 50,
      wind: data.current?.wind_speed_10m ?? hours[0]?.wind ?? 0,
      clouds: data.current?.cloud_cover ?? hours[0]?.clouds ?? 0,
      pressure: data.current?.pressure_msl ?? hours[0]?.pressure ?? 1013,
      condition: weatherCodeToLabel(data.current?.weather_code ?? hours[0]?.code ?? 0),
      time: data.current?.time?.slice(11, 16) ?? hours[0]?.label ?? '',
      peakUv,
    },
    hours,
  }
}

export function scoreHour(hour, activity, comfortOffset = 0) {
  const idealTemp = 22 + comfortOffset
  const h = hour.hourNum
  const isDay = h >= 6 && h <= 18
  const isNight = h >= 20 || h <= 4
  const isGolden = h === 6 || h === 7 || h === 17 || h === 18

  let score = 100

  if (activity === 'run') {
    score -= hour.rain * 1.35
    score -= Math.max(0, hour.wind - 18) * 1.8
    score -= Math.abs(hour.temp - (idealTemp - 2)) * 3.0
    score -= Math.max(0, hour.uv - 7) * 3.5
    if (h >= 22 || h <= 4) score -= 12
  } else if (activity === 'laundry') {
    score -= hour.rain * 2.1
    score -= hour.clouds * 0.45
    if (!isDay) score -= 45
    score += Math.min(10, hour.wind * 0.55)
    if (hour.wind > 28) score -= 15
  } else if (activity === 'bike') {
    score -= hour.rain * 1.6
    score -= Math.max(0, hour.wind - 15) * 2.4
    score -= Math.abs(hour.temp - idealTemp) * 2.4
  } else if (activity === 'stargaze') {
    if (!isNight) return Math.max(5, Math.round(20 - hour.rain * 0.2))
    score -= hour.rain * 2.0
    score -= hour.clouds * 1.05
    score -= Math.max(0, hour.wind - 18) * 1.2
  } else if (activity === 'photo') {
    if (!isGolden) score -= 36
    score -= hour.rain * 1.8
    const cloudPenalty =
      hour.clouds < 15 ? 8 : hour.clouds <= 45 ? 0 : (hour.clouds - 45) * 0.9
    score -= cloudPenalty
  }

  return Math.max(0, Math.min(100, Math.round(score)))
}

export function findBestWindow(hours, scores) {
  if (!hours.length) {
    return { start: 0, end: 0, avg: 0 }
  }
  let bestStart = 0
  let bestEnd = 0
  let bestAvg = -1

  for (let i = 0; i < scores.length; i++) {
    if (i + 2 < scores.length) {
      const avg3 = (scores[i] + scores[i + 1] + scores[i + 2]) / 3
      const min3 = Math.min(scores[i], scores[i + 1], scores[i + 2])
      if (avg3 > bestAvg && min3 >= 55) {
        bestAvg = avg3
        bestStart = i
        bestEnd = i + 2
      }
    }
    if (scores[i] > bestAvg) {
      bestAvg = scores[i]
      bestStart = i
      bestEnd = i
    }
  }
  return { start: bestStart, end: bestEnd, avg: Math.round(bestAvg) }
}

export function verdictFor(score) {
  if (score >= 75) return { label: 'GO', tone: 'success' }
  if (score >= 50) return { label: 'CAUTION', tone: 'warning' }
  return { label: 'SKIP', tone: 'error' }
}

export function analyzePressure(hours) {
  if (hours.length < 2) {
    return {
      risk: 'Stable',
      tone: 'success',
      summary: 'Insufficient data',
      advice: 'Check back soon for pressure trend.',
    }
  }

  let maxDrop = 0
  let dropRange = [hours[0].label, hours[0].label]

  for (let i = 0; i < hours.length; i++) {
    const windowEnd = Math.min(hours.length - 1, i + 6)
    for (let j = i + 1; j <= windowEnd; j++) {
      const diff = hours[i].pressure - hours[j].pressure
      if (diff > maxDrop) {
        maxDrop = diff
        dropRange = [hours[i].label, hours[j].label]
      }
    }
  }

  const netChange = hours[hours.length - 1].pressure - hours[0].pressure

  if (maxDrop >= 5) {
    return {
      risk: 'High Sensitivity',
      tone: 'error',
      summary: `-${maxDrop.toFixed(1)} hPa drop (${dropRange[0]}–${dropRange[1]})`,
      advice: 'Rapid pressure drop — migraine / sinus trigger watch',
    }
  }
  if (maxDrop >= 2.5) {
    return {
      risk: 'Moderate Shift',
      tone: 'warning',
      summary: `-${maxDrop.toFixed(1)} hPa dip (${dropRange[0]}–${dropRange[1]})`,
      advice: 'Hydrate early before the pressure dip',
    }
  }
  const sign = netChange >= 0 ? '+' : ''
  return {
    risk: 'Stable',
    tone: 'success',
    summary: `${sign}${netChange.toFixed(1)} hPa over next 24h`,
    advice: 'Minimal barometric fluctuation expected',
  }
}

export function mapStopToHour(stopTime, hours) {
  if (!hours.length) return null
  const [targetH, targetM] = stopTime.split(':').map((n) => Number.parseInt(n, 10))
  const targetMins = (Number.isFinite(targetH) ? targetH : 12) * 60 + (Number.isFinite(targetM) ? targetM : 0)

  let closest = hours[0]
  let smallestDiff = Infinity

  for (const h of hours) {
    const diff = Math.abs(h.hourNum * 60 - targetMins)
    if (diff < smallestDiff) {
      smallestDiff = diff
      closest = h
    }
  }
  return closest
}
