import { describe, expect, it, vi } from 'vitest';
import { GoneException } from '@nestjs/common';
import { LeadsController } from '../../presentation/leads.controller';

describe('Removed cross-dealer actions', () => {
  it.each(['copy','reassign'] as const)('rejects an old client calling %s without accessing data', (action) => {
    const query=vi.fn();
    const controller=new LeadsController({query} as never,{verifySession:()=>true} as never,{} as never);
    expect(()=>controller[action]({cookies:{dealeradmin_session:'session'}} as never)).toThrow(GoneException);
    expect(query).not.toHaveBeenCalled();
  });
});
