'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { isPortfolioMode, portfolioWriteBlockedMessage } from '../../infrastructure/portfolio/portfolio-repository';
import { useLanguage } from '../../lib/i18n';
import { createLead, updateLead } from '../../infrastructure/operator/lead-actions-api';

type ManualLeadForm = {
  name: string;
  phone: string;
  vehicle_type: string;
  down_payment: string;
  purchase_timeline: string;
  documents: string;
  identification: string;
  bank_account: string;
};

type AlreadySentLead = { name: string; phone: string };

export type EditableLead = {
  id: string;
  dealerId: string;
  name: string;
  phone: string;
  vehicleType: string | null;
  downPayment: string | null;
  identification: string | null;
  bankAccount: string | null;
  documents: string | null;
  purchaseTimeline: string | null;
};

interface AddLeadModalProps {
  isOpen: boolean;
  onClose: () => void;
  dealerId: string;
  onLeadAdded: () => void;
  editingLead?: EditableLead | null;
  onLeadUpdated?: () => void;
}

const initialForm: ManualLeadForm = {
  name: '',
  phone: '',
  vehicle_type: '',
  down_payment: '',
  purchase_timeline: '',
  documents: '',
  identification: '',
  bank_account: '',
};

function getResponseMessage(body: unknown, fallback: string): string {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const message = body.message;
    if (Array.isArray(message)) return message.join(', ');
    if (typeof message === 'string') return message;
  }
  return fallback;
}

function getBodyString(body: unknown, key: string, fallback: string): string {
  if (typeof body === 'object' && body !== null && key in body) {
    const value = (body as Record<string, unknown>)[key];
    return typeof value === 'string' && value.trim() ? value : fallback;
  }
  return fallback;
}

export function AddLeadModal({ isOpen, onClose, dealerId, onLeadAdded, editingLead, onLeadUpdated }: AddLeadModalProps) {
  const { language, t } = useLanguage();
  const [formData, setFormData] = useState<ManualLeadForm>(initialForm);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [alreadySentLead, setAlreadySentLead] = useState<AlreadySentLead | null>(null);
  const [visibleViewport, setVisibleViewport] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const isEditMode = Boolean(editingLead);

  useEffect(() => {
    if (!isOpen) return undefined;
    const viewport = window.visualViewport;
    if (!viewport) return undefined;

    const syncViewport = () => setVisibleViewport({
      top: viewport.offsetTop,
      left: viewport.offsetLeft,
      width: viewport.width,
      height: viewport.height,
    });
    syncViewport();
    viewport.addEventListener('resize', syncViewport);
    viewport.addEventListener('scroll', syncViewport);
    return () => {
      viewport.removeEventListener('resize', syncViewport);
      viewport.removeEventListener('scroll', syncViewport);
      setVisibleViewport(null);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !loading) onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  useEffect(() => {
    if (isOpen) {
      setAlreadySentLead(null);
      setError('');
      setFormData(editingLead ? {
        name: editingLead.name,
        phone: editingLead.phone,
        vehicle_type: editingLead.vehicleType ?? '',
        down_payment: editingLead.downPayment ?? '',
        purchase_timeline: editingLead.purchaseTimeline ?? '',
        documents: editingLead.documents ?? '',
        identification: editingLead.identification ?? '',
        bank_account: editingLead.bankAccount ?? '',
      } : initialForm);
    }
  }, [editingLead, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setAlreadySentLead(null);
      setError('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    setFormData((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (isPortfolioMode) {
      setError(language === 'es' ? portfolioWriteBlockedMessage : 'Demo mode: this action is disabled to protect production data.');
      return;
    }
    setLoading(true);

    try {
      const response = isEditMode && editingLead
        ? await updateLead(editingLead.id, { dealerId, ...formData })
        : await createLead(dealerId, formData);
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error(getResponseMessage(body, t.modal.errors.save));

      if (!isEditMode && typeof body === 'object' && body !== null && 'alreadySent' in body && body.alreadySent === true) {
        setAlreadySentLead({
          name: getBodyString(body, 'leadName', formData.name),
          phone: getBodyString(body, 'leadPhone', formData.phone),
        });
        setFormData(initialForm);
        return;
      }

      setFormData(initialForm);
      onClose();
      if (isEditMode) onLeadUpdated?.();
      else onLeadAdded();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t.modal.errors.connection);
    } finally {
      setLoading(false);
    }
  }

  const inputClass = 'w-full min-h-11 rounded border border-[var(--border)] bg-[var(--page)] px-3 py-2 text-base text-[var(--text)] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/15';
  const labelClass = 'mb-1 block text-xs font-semibold text-[var(--text-muted)]';

  function acknowledgeAlreadySent() {
    setAlreadySentLead(null);
    onClose();
    onLeadAdded();
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-4"
      style={visibleViewport ? {
        top: visibleViewport.top,
        left: visibleViewport.left,
        right: 'auto',
        bottom: 'auto',
        width: visibleViewport.width,
        height: visibleViewport.height,
      } : undefined}
      role="presentation"
    >
      <div
        className="flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[0_24px_70px_rgba(19,32,29,0.22)] sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-lead-modal-title"
      >
        <div className="mb-4 flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border)] pb-3 sm:mb-5 sm:pb-4">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--brand)]">{isEditMode ? t.modal.editEyebrow : t.modal.eyebrow}</p>
            <h2 id="add-lead-modal-title" className="text-lg font-semibold tracking-[-0.02em] text-[var(--text)]">{isEditMode ? t.modal.editTitle : t.modal.title}</h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">{t.modal.optional}</p>
          </div>
          <button type="button" onClick={onClose} disabled={loading} aria-label={t.modal.close} className="rounded p-1 text-xl leading-none text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-raised)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-50">×</button>
        </div>

        {alreadySentLead ? <section className="space-y-5" aria-live="polite" aria-labelledby="already-sent-lead-title">
          <div className="flex items-start gap-3 rounded border border-[var(--brand)]/30 bg-[var(--brand-soft)]/45 p-4">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-white" aria-hidden="true">✓</span>
            <div>
              <h3 id="already-sent-lead-title" className="text-base font-semibold text-[var(--text)]">{t.modal.alreadySentTitle}</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">{t.modal.alreadySentBody(alreadySentLead.name, alreadySentLead.phone)}</p>
            </div>
          </div>
          <div className="flex justify-end border-t border-[var(--border)] pt-4">
            <button type="button" onClick={acknowledgeAlreadySent} className="min-h-11 rounded bg-[var(--brand)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]">{t.modal.accept}</button>
          </div>
        </section> : <>
        {error && <div role="alert" className="mb-4 rounded border border-[var(--error)]/30 bg-[var(--error)]/10 px-3 py-2 text-sm text-[var(--error)]">{error}</div>}

        <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-col" id="manual-lead-form">
          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain pr-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="manual-lead-name" className={labelClass}>{t.modal.fullName} <span aria-hidden="true">*</span></label>
              <input id="manual-lead-name" required name="name" value={formData.name} onChange={handleChange} className={inputClass} />
            </div>
            <div>
              <label htmlFor="manual-lead-phone" className={labelClass}>{t.modal.mobile} <span aria-hidden="true">*</span></label>
              <input id="manual-lead-phone" required inputMode="tel" name="phone" value={formData.phone} onChange={handleChange} className={inputClass} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="manual-lead-vehicle" className={labelClass}>{t.modal.vehicleType}</label>
              <input id="manual-lead-vehicle" name="vehicle_type" value={formData.vehicle_type} onChange={handleChange} placeholder={t.modal.placeholders.vehicle} className={inputClass} />
            </div>
            <div>
              <label htmlFor="manual-lead-down" className={labelClass}>{t.modal.downPayment}</label>
              <input id="manual-lead-down" name="down_payment" value={formData.down_payment} onChange={handleChange} placeholder={t.modal.placeholders.down} className={inputClass} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="manual-lead-identification" className={labelClass}>{t.modal.identification}</label>
              <input id="manual-lead-identification" name="identification" value={formData.identification} onChange={handleChange} placeholder={t.modal.placeholders.identification} className={inputClass} />
            </div>
            <div>
              <label htmlFor="manual-lead-bank" className={labelClass}>{t.modal.bankAccount}</label>
              <input id="manual-lead-bank" name="bank_account" value={formData.bank_account} onChange={handleChange} placeholder={t.modal.placeholders.bank} className={inputClass} />
            </div>
          </div>

          <div>
            <label htmlFor="manual-lead-timeline" className={labelClass}>{t.modal.purchaseTimeline}</label>
            <input id="manual-lead-timeline" name="purchase_timeline" value={formData.purchase_timeline} onChange={handleChange} placeholder={t.modal.placeholders.timeline} className={inputClass} />
          </div>

          <div>
            <label htmlFor="manual-lead-documents" className={labelClass}>{t.modal.documents}</label>
            <input id="manual-lead-documents" name="documents" value={formData.documents} onChange={handleChange} placeholder={t.modal.placeholders.documents} className={inputClass} />
          </div>
          </div>

          <div className="mt-4 flex shrink-0 items-center justify-end gap-3 border-t border-[var(--border)] bg-[var(--surface)] pt-3 sm:pt-4">
            <button type="button" onClick={onClose} disabled={loading} className="min-h-11 rounded border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-raised)] disabled:cursor-not-allowed disabled:opacity-50">{t.modal.cancel}</button>
            <button type="submit" disabled={loading} className="min-h-11 rounded bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--brand-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-50">{loading ? t.modal.saving : isEditMode ? t.modal.saveEdit : t.modal.add}</button>
          </div>
        </form>
        </>}
      </div>
    </div>,
    document.body,
  );
}
