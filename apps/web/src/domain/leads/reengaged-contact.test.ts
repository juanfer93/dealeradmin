import { describe,expect,it } from 'vitest';
import { formatReengagedContact } from './reengaged-contact';

describe('Returning contact clipboard',()=>{
  it('keeps the returning-contact message available after removal of dealer copying',()=>{
    expect(formatReengagedContact('Jose Romero','+13212343212')).toBe('*Jose Romero +13212343212 volvio a escribir*');
    expect(formatReengagedContact('Jose Romero','+13212343212',3)).toContain('escribe de forma insistente');
    expect(formatReengagedContact('Jose Romero','+13212343212',1,'en')).toContain('writes again');
  });
});
