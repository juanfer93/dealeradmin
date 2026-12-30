'use client';

import React, { useEffect, useState } from 'react';
import { apiFetch } from '../../infrastructure/http/api-client';

type Notice = {
  eventKey:string;unread:boolean;status:'completed'|'failed';occurredAt:string|null;nextRunAt:string|null;
  summary:{conversations:number;messages:number;logs:number}|null;
};

export function HistoryRetentionNotice({language}:{language:'es'|'en'}) {
  const [notice,setNotice]=useState<Notice|null>(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState(false);
  const es=language==='es';
  useEffect(()=>{
    let active=true;
    const load=async()=>{
      if(document.visibilityState==='hidden')return;
      try {
        const response=await apiFetch('/api/maintenance/history-retention');
        if(!response.ok)return;
        const result=await response.json() as {notification?:Notice|null};
        if(active)setNotice(result.notification?.unread?result.notification:null);
      } catch { /* Leave the lead queue usable during a maintenance-status outage. */ }
    };
    void load();
    const timer=window.setInterval(()=>void load(),60000);
    const refresh=()=>void load();
    window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
    return()=>{active=false;window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  if(!notice)return null;
  const acknowledge=async()=>{
    if(saving)return;
    setSaving(true);setError(false);
    try {
      const response=await apiFetch('/api/maintenance/history-retention/acknowledge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({eventKey:notice.eventKey})});
      if(!response.ok)throw new Error('Acknowledgement failed');
      setNotice(null);
    } catch {setError(true);} finally {setSaving(false);}
  };
  const date=(value:string|null)=>value?new Intl.DateTimeFormat(es?'es-CO':'en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Bogota'}).format(new Date(value)):'';
  const completed=notice.status==='completed';
  return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="history-retention-notice-title" aria-describedby="history-retention-notice-description" onKeyDown={event=>{if(event.key==='Escape')void acknowledge();}} className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--brand)]">{es?'Mantenimiento de DealerAdmin':'DealerAdmin maintenance'}</p>
      <h2 id="history-retention-notice-title" className="mt-2 text-xl font-semibold">{completed?(es?'Limpieza de historial completada':'History cleanup completed'):(es?'La limpieza quedó pendiente':'History cleanup is pending')}</h2>
      <p id="history-retention-notice-description" className="mt-3 text-sm leading-6 text-[var(--text-muted)]">{completed?(es?'Se retiró el historial antiguo elegible. Tus leads, su calificación y los documentos se conservaron.':'Eligible old history was removed. Your leads, qualification and documents were preserved.'):(es?'No se pudo completar la limpieza. Se reintentará automáticamente; no necesitas iniciarla de nuevo.':'Cleanup could not finish. It will retry automatically; you do not need to start it again.')}</p>
      {notice.occurredAt&&<p className="mt-3 text-xs text-[var(--text-muted)]">{date(notice.occurredAt)}</p>}
      {completed&&notice.summary&&<dl className="mt-5 grid grid-cols-3 gap-3 rounded-xl bg-[var(--page)] p-4 text-center">
        {[[es?'Conversaciones':'Conversations',notice.summary.conversations],[es?'Mensajes retirados':'Messages removed',notice.summary.messages],[es?'Logs retirados':'Logs removed',notice.summary.logs]].map(([label,value])=><div key={label}><dd className="text-xl font-semibold tabular-nums">{Number(value).toLocaleString(es?'es-CO':'en-US')}</dd><dt className="mt-1 text-xs text-[var(--text-muted)]">{label}</dt></div>)}
      </dl>}
      {completed&&notice.nextRunAt&&<p className="mt-4 text-sm text-[var(--text-muted)]">{es?'Próxima limpieza: ':'Next cleanup: '}{date(notice.nextRunAt)}</p>}
      <p className="mt-2 text-xs text-[var(--text-muted)]">{es?'Cada viernes a las 12:00 p. m., hora de Colombia.':'Every Friday at noon, Colombia time.'}</p>
      {error&&<p role="alert" className="mt-3 text-sm text-[var(--error)]">{es?'No se pudo guardar la confirmación. Intenta otra vez.':'Unable to save acknowledgement. Please try again.'}</p>}
      <div className="mt-6 flex justify-end"><button type="button" autoFocus disabled={saving} onClick={()=>void acknowledge()} className="min-h-11 rounded-lg bg-[var(--brand)] px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving?(es?'Guardando…':'Saving…'):(es?'Entendido':'Got it')}</button></div>
    </section>
  </div>;
}
