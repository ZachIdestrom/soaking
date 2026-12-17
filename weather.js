// Ambient weather: sparkles around the orb when clear, faint streaks for rain, flakes for snow.
// Location is asked for once (a tap), rounded to about 10 km and kept on this phone. Only the
// rounded position is sent, to open-meteo.com (free, no key, no account).

const $ = (id) => document.getElementById(id);
const LABEL = { clear: 'Clear skies', cloud: 'Cloudy', rain: 'Raining', snow: 'Snowing' };

// WMO weather code (what Open-Meteo returns) -> which effect to draw
export function kindOf(code) {
  if (code <= 1) return 'clear';                                    // clear, mainly clear
  if (code <= 48) return 'cloud';                                   // partly cloudy, overcast, fog
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  return 'rain';                                                    // drizzle, rain, showers, thunder
}

const rnd = (a, b) => a + Math.random() * (b - a);
// n particles; the CSS reads each one's position and timing from its style
const bits = (n, style) => Array.from({ length: n }, () => {
  const i = document.createElement('i');
  for (const [k, v] of Object.entries(style())) i.style.setProperty(k, v);
  return i;
});

let shown;
function draw(kind) {
  if (kind === shown) return; // don't restart the animation on every refresh
  shown = kind;
  $('weather').textContent = LABEL[kind];
  $('sky').className = kind;
  $('sky').replaceChildren(...(
    kind === 'rain' ? bits(32, () => ({ left: `${rnd(0, 106)}%`, '--d': `${rnd(.8, 1.5)}s`, '--w': `${-rnd(0, 2)}s`, '--o': rnd(.12, .35) }))
    : kind === 'snow' ? bits(26, () => ({ left: `${rnd(0, 100)}%`, '--d': `${rnd(9, 17)}s`, '--w': `${-rnd(0, 17)}s`, '--o': rnd(.25, .7), '--s': `${rnd(2, 6)}px` }))
    : []));
  $('sparks').replaceChildren(...(kind === 'clear' ? bits(12, () => {
    const a = rnd(0, 2 * Math.PI), r = rnd(14, 50); // scattered around the orb's centre
    return { left: `${50 + Math.cos(a) * r}%`, top: `${50 + Math.sin(a) * r}%`, '--d': `${rnd(2.4, 5)}s`, '--w': `${-rnd(0, 5)}s`, '--s': `${rnd(6, 13)}px` };
  }) : []));
}

async function refresh() {
  const at = JSON.parse(localStorage.getItem('where') || 'null');
  if (!at) return;
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${at[0]}&longitude=${at[1]}&current=weather_code`);
    draw(kindOf((await res.json()).current.weather_code));
  } catch {} // offline or service down: keep whatever is showing
}

export function startWeather() {
  // Asking again on every launch would mean a system pop-up every morning, so the position is kept.
  $('weather').onclick = () => navigator.geolocation.getCurrentPosition(
    (p) => {
      const round = (n) => Math.round(n * 10) / 10; // 0.1 degree is about 10 km: plenty for weather
      localStorage.setItem('where', JSON.stringify([round(p.coords.latitude), round(p.coords.longitude)]));
      refresh();
    },
    () => { $('weather').textContent = 'Location is off'; },
    { maximumAge: 3600e3, timeout: 15000 });
  refresh();
  setInterval(refresh, 30 * 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
}
