// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AppHooksProvider,
  createMockBackend,
  createMockHooks,
  MOCK_COACH,
  MOCK_COMMISSIONER,
  MOCK_STRANGER,
} from '../../state';
import { AuthGate } from '../auth/AuthGate';

afterEach(() => cleanup());

function renderAuth(signedInAs?: string) {
  const backend = createMockBackend(signedInAs ? { signedInAs } : {});
  const hooks = createMockHooks(backend);
  const view = render(
    <AppHooksProvider hooks={hooks}>
      <AuthGate>
        <div data-testid="app-ready">App Ready</div>
      </AuthGate>
    </AppHooksProvider>,
  );
  return { backend, view };
}

describe('AuthGate (D24)', () => {
  it('shows branded sign-in panel, validates email, sends email link, and supports cancel', async () => {
    renderAuth();
    expect(screen.getByText('14TH WARD YOUTH BASEBALL')).toBeTruthy();
    expect(screen.getByText('Spring 2027 Draft')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy();

    // Invalid email triggers inline validation
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bad-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    expect(screen.getByRole('alert').textContent).toContain('full email address');

    // Valid email transitions to Check your email
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: MOCK_COACH } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    await waitFor(() => expect(screen.getByText('Check your email')).toBeTruthy());
    expect(screen.getByText(MOCK_COACH)).toBeTruthy();

    // Cancel returns to sign-in panel
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
  });

  it('handles confirm_email (opened link on another device) and expired link notice', async () => {
    const { backend } = renderAuth();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: MOCK_COACH } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    await waitFor(() => expect(screen.getByText('Check your email')).toBeTruthy());

    // Open link on another device
    backend.openEmailLinkElsewhere();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Confirm your email' })).toBeTruthy());

    // Wrong email stays on confirm_email with error
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'wrong@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not the email'));

    // Expired link shows notice back on sign-in screen
    backend.openExpiredEmailLink();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('expired');
  });

  it('shows "You’re not set up yet" for an unknown email and lets them sign out', async () => {
    renderAuth(MOCK_STRANGER);
    expect(screen.getByRole('heading', { name: 'You’re not set up yet' })).toBeTruthy();
    expect(screen.getByText(MOCK_STRANGER)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Try another email' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy());
  });

  it('auto-routes a single-role user straight through without a chooser (D24)', () => {
    renderAuth(MOCK_COACH);
    expect(screen.getByTestId('app-ready')).toBeTruthy();
    expect(screen.queryByText(/YOUR ACCESS/i)).toBeNull();
  });

  it('always shows the role chooser for a multi-role user and enters the chosen role (D24)', async () => {
    renderAuth(MOCK_COMMISSIONER);
    expect(screen.getByText(/Welcome,/i)).toBeTruthy();
    expect(screen.getByText('AAA · Commissioner')).toBeTruthy();
    expect(screen.getByText('AAA · Coach')).toBeTruthy();
    expect(screen.getByText('Team 1 · Subramanian/Jones')).toBeTruthy();

    fireEvent.click(screen.getByText('AAA · Commissioner'));
    await waitFor(() => expect(screen.getByTestId('app-ready')).toBeTruthy());
  });

  it('falls back to plain "Draft" when seasonLabel is empty before sign-in', () => {
    const backend = createMockBackend({ seasons: [] });
    const hooks = createMockHooks(backend);
    render(
      <AppHooksProvider hooks={hooks}>
        <AuthGate>
          <div data-testid="app-ready">App Ready</div>
        </AuthGate>
      </AppHooksProvider>,
    );
    expect(screen.getByText('Draft')).toBeTruthy();
    expect(screen.queryByText(/Spring 2027/)).toBeNull();
  });
});
