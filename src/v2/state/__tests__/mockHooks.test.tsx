import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppHooksProvider, useAppHooks } from '../AppHooks';
import { MOCK_AAA_ID, MOCK_COACH } from '../mock/fixtures';
import { createMockBackend } from '../mock/mockBackend';
import { createMockHooks } from '../mock/mockHooks';

function Probe() {
  const { useAuth, useDraft } = useAppHooks();
  const auth = useAuth();
  const draft = useDraft(MOCK_AAA_ID);
  return (
    <p>
      {auth.status}|{auth.active?.role}|{draft.columns.length}|{draft.derived?.availablePlayers.length}|
      {String(draft.status.makePick.pending)}
    </p>
  );
}

describe('mock hooks through <AppHooksProvider>', () => {
  it('render a coach view from the synthetic AAA division', () => {
    const hooks = createMockHooks(createMockBackend({ signedInAs: MOCK_COACH }));
    const html = renderToStaticMarkup(
      <AppHooksProvider hooks={hooks}>
        <Probe />
      </AppHooksProvider>,
    );
    expect(html).toBe('<p>ready|coach|12|118|false</p>');
  });

  it('throws a clear error without a provider', () => {
    expect(() => renderToStaticMarkup(<Probe />)).toThrow(/AppHooksProvider/);
  });
});
