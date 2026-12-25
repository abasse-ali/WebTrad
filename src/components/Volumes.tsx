import { useT } from '../i18n';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { applyVolumes } from '../lib/stage';
import { Range } from './Range';

const VOLUMES = [
  { key: 'voiceVolume', name: 'settings.eleven.volume.voice', max: 1.5 },
  { key: 'sfxVolume', name: 'settings.eleven.volume.sfx', max: 1.5 },
  { key: 'ambienceVolume', name: 'settings.eleven.volume.ambience', max: 1 },
] as const;

/** How loud the voices, the sounds and the ambience are: heard at once. */
export function Volumes() {
  const t = useT();
  const { eleven } = useSettings();
  return (
    <>
      {VOLUMES.map(({ key, name, max }) => (
        <label className="field" key={key}>
          <span className="field-row">
            {t(name)} <b>{Math.round(eleven[key] * 100)} %</b>
          </span>
          <Range
            min={0}
            max={max}
            step={0.05}
            value={eleven[key]}
            onChange={(e) => {
              updateSettings({ eleven: { ...getSettings().eleven, [key]: Number(e.target.value) } });
              applyVolumes();
            }}
          />
        </label>
      ))}
    </>
  );
}
