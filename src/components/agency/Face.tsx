import type { Gender } from '../../services/agency';

const HAIR: Record<Gender, string> = {
  female: 'M32 88c-6-20-6-66 24-66s30 46 24 66c-6 2-10 0-10-4 4-10 7-30 2-44-8 2-20 1-27-5-6 10-7 32-3 49 0 4-4 6-10 4z',
  male: 'M35 52c-4-24 8-30 21-30s25 6 21 30c-3-10-7-15-10-16-8 3-18 3-24-1-4 4-6 9-8 17z',
};

/** One drawing for everyone of a gender: the app stores no photos. A plain figure until someone chose. */
export function Face({ gender }: { gender: Gender | null | undefined }) {
  const skin = gender === 'female' ? '#c98d62' : gender ? '#a86f47' : '#9ca3af';
  return (
    <span className={`ag-face ${gender ? `is-${gender}` : ''}`} aria-hidden="true">
      <svg viewBox="0 0 112 124" preserveAspectRatio="xMidYMax slice">
        <path d="M12 124c2-30 20-42 44-42s42 12 44 42z" fill={gender === 'female' ? '#9f1239' : gender ? '#0f766e' : '#9ca3af'} />
        <path d="M46 70h20v16c0 6-20 6-20 0z" fill={gender === 'female' ? '#b07750' : gender ? '#925d39' : skin} />
        <ellipse cx="56" cy="54" rx="20" ry="24" fill={skin} />
        {gender && <path d={HAIR[gender]} fill="#231815" />}
      </svg>
    </span>
  );
}

export function GenderField({ value, onChange }: { value: Gender | undefined; onChange: (g: Gender) => void }) {
  return (
    <fieldset className="ag-genders">
      <legend className="caption-3">Picture</legend>
      {(['female', 'male'] as const).map((g) => (
        <label key={g}><input type="radio" name="gender" required checked={value === g} onChange={() => onChange(g)} /><Face gender={g} />{g === 'female' ? 'Female' : 'Male'}</label>
      ))}
    </fieldset>
  );
}
