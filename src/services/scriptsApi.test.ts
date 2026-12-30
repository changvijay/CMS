import { afterEach, describe, expect, it, vi } from 'vitest';

const sendJson = vi.fn();
vi.mock('./api', () => ({ sendJson: (...a: unknown[]) => sendJson(...a) }));
const { getCalendar, listGoals, listTodos } = await import('./scriptsApi');

afterEach(() => sendJson.mockReset());

describe('reading parts of the scripts workspace', () => {
  it('sends everything asked for at once as one request, and gives each its own answer', async () => {
    sendJson.mockResolvedValue({ parts: [{ data: ['goal'] }, { error: 'Bad range.' }, { data: ['todo'] }] });
    const [goals, calendar, todos] = await Promise.allSettled([listGoals('t'), getCalendar('t', 'a', 'b'), listTodos('t')]);
    expect(sendJson).toHaveBeenCalledTimes(1);
    expect(sendJson.mock.calls[0][3].parts).toEqual([{ name: 'goals' }, { name: 'calendar', from: 'a', to: 'b' }, { name: 'todos' }]);
    expect(goals).toMatchObject({ value: ['goal'] });
    expect(calendar).toMatchObject({ status: 'rejected', reason: new Error('Bad range.') });
    expect(todos).toMatchObject({ value: ['todo'] });
  });

  it('never mixes two sign-ins, and fails every part when the request fails', async () => {
    sendJson.mockRejectedValue(new Error('offline'));
    const all = await Promise.allSettled([listGoals('a'), listTodos('a'), listTodos('b')]);
    expect(sendJson.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    expect(all.every((r) => r.status === 'rejected')).toBe(true);
  });
});
