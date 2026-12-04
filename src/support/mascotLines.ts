// What Pixel says on the support page, by the section on screen.
import { MASCOT_NAME, type Mood, type SectionLines } from '../privacy/mascotMood';

export const SECTION_MOODS: Partial<Record<string, Mood>> = {
  connect: 'thinking',
  replies: 'excited',
  account: 'love',
};

export const LINES: SectionLines = {
  intro: [
    `Hi, I am ${MASCOT_NAME}. Stuck? Let's get you unstuck.`,
    'Most answers are on this page. Press a question to open it.',
    'Still lost? The email button reaches a real person, not me.',
  ],
  start: [
    'Forgot your password? One email and we will sort it out.',
    'Username or email both work for signing in.',
    'The app and the website share one account.',
  ],
  connect: [
    'Account gone quiet? Try Update token first, then Reconnect.',
    'Instagram needs a Business or Creator account. Personal ones are shy.',
    'Connections renew themselves. I just keep an eye on them.',
  ],
  data: [
    'Empty chart? Press Update data and give it a few seconds.',
    'I refresh every account at 2 AM IST while you sleep.',
    'Demographics show up once you pass 100 followers.',
  ],
  publish: [
    'Red number on a tab? That post type wants different media.',
    'A failed platform can be retried without reposting the rest.',
    'Facebook schedules need 10 minutes to 30 days of notice.',
  ],
  replies: [
    'Setup check must be all green before replies go out.',
    'Use Try it. It is a dress rehearsal, nobody sees it.',
    'Instagram allows one private reply per comment. Rules are rules.',
  ],
  account: [
    'Want everything deleted? One email does it.',
    'Every table downloads as CSV. Your numbers are yours.',
    'We never ask for your password. Not even me.',
  ],
  contact: [
    'A screenshot saves us three emails. Trust me.',
    'Tell us the platform and account name, and we can jump straight in.',
    'Thanks for reading to the end. Gold star for you.',
  ],
  other: [
    `Hi, I am ${MASCOT_NAME}. Press me any time for a tip.`,
    'I follow your cursor. It is my favourite toy.',
    'Scroll on, I will keep watch.',
  ],
};
