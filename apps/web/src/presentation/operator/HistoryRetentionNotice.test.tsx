import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HistoryRetentionNotice } from './HistoryRetentionNotice';

const notice={eventKey:'completed:run-1',unread:true,status:'completed',occurredAt:'2026-12-25T17:05:00Z',nextRunAt:'2027-01-01T17:00:00Z',summary:{conversations:12,messages:240,logs:50}};
const response=(notification:unknown)=>new Response(JSON.stringify({configured:true,notification}),{status:200,headers:{'Content-Type':'application/json'}});

describe('HistoryRetentionNotice',()=>{
  afterEach(()=>{cleanup();vi.restoreAllMocks();});
  it('shows the result and next date and persists Entendido before closing',async()=>{
    const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(response(notice)).mockResolvedValueOnce(new Response('{"acknowledged":true}',{status:200}));
    render(<HistoryRetentionNotice language="es" />);
    expect(await screen.findByRole('dialog')).toHaveTextContent('Limpieza de historial completada');
    expect(screen.getByRole('dialog')).toHaveTextContent('Tus leads, su calificación y los documentos se conservaron.');
    expect(screen.getByText('240')).toBeInTheDocument();
    expect(screen.getByText(/Próxima limpieza/)).toBeInTheDocument();
    expect(screen.getByText('Cada viernes a las 12:00 p. m., hora de Colombia.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Entendido'}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fetch).toHaveBeenLastCalledWith('/api/maintenance/history-retention/acknowledge',expect.objectContaining({method:'POST',body:JSON.stringify({eventKey:notice.eventKey})}));
  });
  it('does not repeat a previously acknowledged result',async()=>{
    const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValue(response({...notice,unread:false}));
    render(<HistoryRetentionNotice language="es" />);
    await waitFor(()=>expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('explains a failure without displaying counts from an older successful cleanup',async()=>{
    vi.spyOn(globalThis,'fetch').mockResolvedValue(response({...notice,status:'failed',summary:null,eventKey:'failed:run-2'}));
    render(<HistoryRetentionNotice language="es" />);
    expect(await screen.findByRole('dialog')).toHaveTextContent('La limpieza quedó pendiente');
    expect(screen.getByRole('dialog')).toHaveTextContent('Se reintentará automáticamente');
    expect(screen.queryByText('Mensajes retirados')).not.toBeInTheDocument();
  });
});
