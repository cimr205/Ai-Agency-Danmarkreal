import { describe, it, expect } from 'vitest';
import { pathToModule } from '@/hooks/api/useModuleAccess';

describe('module paths match like the router', () => {
  it.each(['finance/invoices', 'Finance/Invoices', 'finance/invoices/', '/finance//invoices'])('%s is finance', (p) => {
    expect(pathToModule(p)).toBe('finance');
  });
  it('keeps the profile page open however it is written', () => {
    expect(pathToModule('Settings/Profile/')).toBeNull();
  });
});
