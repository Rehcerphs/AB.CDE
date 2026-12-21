import {useEffect, useLayoutEffect, useState} from 'react';
import './theme.css';

type Choice = 'auto' | 'light' | 'dark';
// Classic also removes this key when the system preference is selected.
const key = 'ab-theme';
function preference(value: string | null): Choice {
  return value === 'light' || value === 'dark' ? value : 'auto';
}
function initial(): Choice {
  try { return preference(localStorage.getItem(key)); }
  catch { return 'auto'; }
}

export function ThemeSelector() {
  const [choice, set] = useState(initial);
  const [temporary, warn] = useState(false);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      root.dataset.bridgeTheme = choice === 'auto' ? (scheme.matches ? 'dark' : 'light') : choice;
    };
    apply();
    if (choice === 'auto') scheme.addEventListener('change', apply);
    return () => {
      scheme.removeEventListener('change', apply);
      delete root.dataset.bridgeTheme;
    };
  }, [choice]);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== null && event.key !== key) return;
      set(preference(event.newValue));
      warn(false);
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  function change(value: Choice) {
    set(value);
    try {
      if (value === 'auto') localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      warn(false);
    } catch { warn(true); }
  }
  return <label className="bridge-theme-picker">
    Theme
    <select aria-label="Theme" value={choice} onChange={event => change(preference(event.target.value))}>
      <option value="auto">Auto</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
    {temporary && <span role="status">This tab only</span>}
  </label>;
}
