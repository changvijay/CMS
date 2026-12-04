// The CMS Studio support page (/support). Brings Pixel to life with support-page lines and tells
// it which help topic is on screen. The mascot itself is shared with the privacy page.
import '../privacy/mascot.css';
import { startMascot } from '../privacy/mascot';
import { LINES, SECTION_MOODS } from './mascotLines';

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.getElementById('mascot');

// Every third click suggests somewhere else on the site.
const LINKS = [
  { href: '/manual/', label: 'Read the user manual' },
  { href: 'mailto:info@changtechs.com?subject=CMS%20Studio%20support', label: 'Email support' },
  { href: '/', label: 'See CMS Analytics Studio' },
];
let tip = 0;

const pixel = root
  ? startMascot(root, { reduce, lines: LINES, sectionMoods: SECTION_MOODS, cta: () => LINKS[tip++ % LINKS.length] })
  : null;

if (pixel) {
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) pixel.setSection(en.target.id in LINES ? en.target.id : 'other');
  }, { rootMargin: '-45% 0px -50% 0px' });
  document.querySelectorAll<HTMLElement>('main section[id]').forEach((el) => io.observe(el));
}
