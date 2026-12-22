import { Fold } from "./Fold";
import { useEffect, useState } from "react";
import {
  THEME_PRESETS,
  fromFourColours,
  loadLogo,
  readThemeSettings,
  resolveTheme,
  saveThemeSettings,
  type Palette,
  type ThemeId,
  type ThemeSettings,
} from "../theme";

/** A small preview: the stage colour with sung text, the console colour and three dots. */
function Swatch({ palette, glyph }: { palette: Palette; glyph: string }) {
  return (
    <span className="theme-swatch" aria-hidden="true">
      <span className="sw-bg" style={{ background: palette.bg }} />
      <span className="sw-stage" style={{ background: palette.stage, color: palette.accent }}>
        {glyph}
      </span>
      <span className="sw-dots">
        {[palette.primary, palette.accent, palette.secondary].map((colour, index) => (
          <i key={index} style={{ background: colour }} />
        ))}
      </span>
    </span>
  );
}

const CUSTOM_FIELDS: { key: keyof ThemeSettings["custom"]; label: string }[] = [
  { key: "bg", label: "พื้นหลังแผงควบคุม" },
  { key: "stage", label: "พื้นจอเวที" },
  { key: "accent", label: "สีเนื้อร้อง / ไฮไลต์" },
  { key: "primary", label: "สีหลัก" },
];

/** Settings card: preset themes, a theme from the event logo, or four colours. */
export function ThemePanel() {
  const [settings, setSettings] = useState<ThemeSettings>(readThemeSettings);
  const [logoError, setLogoError] = useState("");

  // The tablet admin page or the TV window may change the theme too.
  useEffect(() => {
    const refresh = () => setSettings(readThemeSettings());
    window.addEventListener("kuma-theme", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("kuma-theme", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  function update(next: ThemeSettings) {
    setSettings(next);
    saveThemeSettings(next);
  }

  function pick(id: ThemeId) {
    update({ ...settings, id });
  }

  async function onLogo(file: File | undefined) {
    if (!file) return;
    setLogoError("");
    try {
      const { logo, palette } = await loadLogo(file);
      update({ ...settings, id: "logo", logo, logoPalette: palette });
      if (!palette) setLogoError("รูปนี้แทบไม่มีสี ใช้สีจากธีมกำหนดเองแทน");
    } catch (error) {
      setLogoError(String(error instanceof Error ? error.message : error));
    }
  }

  const logoPalette = settings.logoPalette ?? fromFourColours(settings.custom);
  return (
    <Fold id="theme" title="ธีม" value={themeName(resolveTheme(settings).id)}>
      <div className="theme-grid" role="radiogroup" aria-label="ธีม">
        {THEME_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={settings.id === preset.id}
            className={`theme-card${settings.id === preset.id ? " is-on" : ""}`}
            onClick={() => pick(preset.id)}
          >
            <Swatch palette={preset.palette} glyph={preset.decor[0]} />
            {preset.name}
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={settings.id === "logo"}
          className={`theme-card${settings.id === "logo" ? " is-on" : ""}`}
          disabled={!settings.logo}
          title={settings.logo ? "" : "อัปโหลดโลโก้ด้านล่างก่อน"}
          onClick={() => pick("logo")}
        >
          <Swatch palette={logoPalette} glyph="★" />
          ตามโลโก้
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={settings.id === "custom"}
          className={`theme-card${settings.id === "custom" ? " is-on" : ""}`}
          onClick={() => pick("custom")}
        >
          <Swatch palette={fromFourColours(settings.custom)} glyph="✎" />
          กำหนดเอง
        </button>
      </div>

      <div className="theme-logo">
        <label className="btn-file">
          <span>{settings.logo ? "เปลี่ยนโลโก้งาน" : "อัปโหลดโลโก้งาน"}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            hidden
            onChange={(event) => {
              void onLogo(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        {settings.logo && (
          <>
            <img src={settings.logo} alt="โลโก้งาน" />
            <button type="button" onClick={() => update({ ...settings, logo: null, logoPalette: null, id: settings.id === "logo" ? "kuma" : settings.id })}>
              เอาโลโก้ออก
            </button>
          </>
        )}
        <small className="set-note">โลโก้ขึ้นบนจอรอ และธีม "ตามโลโก้" ใช้สีจากรูป</small>
        {logoError && <small className="set-note" role="alert">{logoError}</small>}
      </div>

      {settings.id === "custom" && (
        <div className="theme-colors">
          {CUSTOM_FIELDS.map((field) => (
            <label key={field.key}>
              {field.label}
              <input
                type="color"
                value={settings.custom[field.key]}
                onChange={(event) =>
                  update({ ...settings, custom: { ...settings.custom, [field.key]: event.target.value } })
                }
              />
            </label>
          ))}
          <small className="set-note">สีอื่นคำนวณให้เอง และปรับให้ตัวหนังสืออ่านออกเสมอ</small>
        </div>
      )}
      <small className="set-note">ธีมปัจจุบัน: {themeName(resolveTheme(settings).id)} · จอทีวีเปลี่ยนตามทันที</small>
    </Fold>
  );
}

function themeName(id: ThemeId) {
  if (id === "logo") return "ตามโลโก้";
  if (id === "custom") return "กำหนดเอง";
  return THEME_PRESETS.find((preset) => preset.id === id)?.name ?? id;
}
