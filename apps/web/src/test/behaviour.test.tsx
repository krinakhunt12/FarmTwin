import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import axios from 'axios';
import i18n from '../locales/i18n';
import { PHRASES } from '../locales/phrases';
import { PageHeader } from '../components/UI';
import { useAuthStore } from '../stores/authStore';
import { useToastStore, toast } from '../stores/toastStore';
import { refreshSession } from '../services/api';

const user = { id: '1', name: 'A', email: 'a@b.c', role: 'farmer' as const, language: 'en' as const, emailVerified: true, isActive: true };

describe('session handling', () => {
  it('never writes the access token or profile to localStorage', () => {
    useAuthStore.getState().setSession(user, 'secret-token');
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-token');
    expect(JSON.stringify({ ...localStorage })).not.toContain('a@b.c');
    useAuthStore.getState().clearSession();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('sends one refresh request for concurrent callers', async () => {
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { user, accessToken: 't2' } } });
    const results = await Promise.all([refreshSession(), refreshSession(), refreshSession()]);
    expect(results).toEqual(['t2', 't2', 't2']);
    expect(post).toHaveBeenCalledTimes(1);
    post.mockRestore();
  });
});

describe('translation and notices', () => {
  it('translates page titles into Gujarati and Hindi', async () => {
    await i18n.changeLanguage('gu');
    const view = render(<PageHeader title="Budget Management" />);
    expect(screen.getByRole('heading').textContent).toBe('બજેટ વ્યવસ્થાપન');
    view.unmount();
    await i18n.changeLanguage('hi');
    render(<PageHeader title="Budget Management" />);
    expect(screen.getByRole('heading').textContent).toBe('बजट प्रबंधन');
    await i18n.changeLanguage('en');
  });

  it('has a Hindi and Gujarati string for every phrase', () => {
    for (const row of PHRASES) expect(row.every((text) => text.trim().length > 0)).toBe(true);
  });

  it('does not stack duplicate toasts', () => {
    toast('danger', 'Network down');
    toast('danger', 'Network down');
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });
});
