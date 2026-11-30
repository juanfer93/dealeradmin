'use client';

import { useState } from 'react';
import { isPortfolioMode, portfolioWriteBlockedMessage } from '../../infrastructure/portfolio/portfolio-repository';
import { useLanguage } from '../../lib/i18n';
import { reassignLead } from '../../infrastructure/operator/lead-actions-api';

type ReassignDropdownProps = {
  leadId: string;
  currentDealerId: string;
  dealers: Array<{ id: string; name: string; manualAssignment?: boolean }>;
  enabled?: boolean;
  onReassigned: () => Promise<void> | void;
};

export function ReassignDropdown({ leadId, currentDealerId, dealers, enabled = false, onReassigned }: ReassignDropdownProps) {
  const { language, t } = useLanguage();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const options = dealers.filter((dealer) => dealer.id !== currentDealerId && !dealer.manualAssignment);
  if (!enabled || options.length === 0) return null;

  async function handleChange(targetDealerId: string) {
    if (!targetDealerId) return;
    setLoading(true);
    setError('');
    try {
      if (isPortfolioMode) throw new Error(language === 'es' ? portfolioWriteBlockedMessage : 'Demo mode: this action is disabled to protect production data.');
      const response = await reassignLead(leadId, currentDealerId, targetDealerId);
      if (!response.ok) throw new Error(t.reassign.error);
      await onReassigned();
    } catch (reassignError) {
      setError(reassignError instanceof Error ? reassignError.message : t.reassign.error);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-w-[132px] items-center gap-1.5">
      <label className="sr-only" htmlFor={`reassign-${leadId}`}>{t.reassign.label}</label>
      <select
        id={`reassign-${leadId}`}
        aria-label={t.reassign.label}
        defaultValue=""
        disabled={loading}
        onChange={(event) => void handleChange(event.target.value)}
        className="min-h-11 rounded border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--text-muted)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] disabled:opacity-60"
      >
        <option value="" disabled>{loading ? t.reassign.saving : t.reassign.choose}</option>
        {options.map((dealer) => <option key={dealer.id} value={dealer.id}>{dealer.name}</option>)}
      </select>
      {error && <span role="alert" className="sr-only">{error}</span>}
    </div>
  );
}
