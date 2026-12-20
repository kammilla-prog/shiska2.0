// ── Шишка v2: шесть тем оформления ───────────────────────────────────────
// id соответствуют [data-theme='…'] в styles.css. Выбор хранится в
// localStorage ('shishka.v2') и применяется на <html data-theme="…">.

export const THEMES = [
  { id: 'spring', label: 'Весна',   hint: 'молодой зелёный, шалфейный, молочный',
    colors: ['#f4f5ec', '#a9c3a0', '#5c7a4d'] },
  { id: 'summer', label: 'Лето',    hint: 'насыщенный травяной и лесной зелёный',
    colors: ['#edf4e3', '#6aa84f', '#2f6b34'] },
  { id: 'autumn', label: 'Осень',   hint: 'охра, терракота, бежевый',
    colors: ['#f5eee1', '#d9a05b', '#a85b28'] },
  { id: 'winter', label: 'Зима',    hint: 'холодный голубой, серый и хвойный',
    colors: ['#edf1f4', '#9db8c9', '#4a6f8a'] },
  { id: 'light',  label: 'Светлая', hint: 'нейтральная молочная',
    colors: ['#f6f4ef', '#d8d5cc', '#77806a'] },
  { id: 'dark',   label: 'Тёмная',  hint: 'глубокий хвойный и тёмно-серый',
    colors: ['#141d18', '#2c3a32', '#a3c193'] },
];

export const DEFAULT_THEME = 'spring';

export function themeById(id) { return THEMES.find(t => t.id === id) || null; }
