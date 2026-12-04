import { describe, it, expect } from 'vitest';
import { isContatoErrado } from '../../server/mckmensagem/contatoErrado.js';

describe('contato errado (v1.63.6)', () => {
  it('reconhece número ou pessoa errada', () => {
    for (const t of ['Número errado', 'acho que é engano', 'Não sou eu', 'não conheço essa empresa não', 'vc mandou pra pessoa errada', 'Foi engano', 'não tem ninguém com esse nome aqui']) expect(isContatoErrado(t), t).toBe(true);
  });
  it('não confunde com recusa ou interesse', () => {
    for (const t of ['não tenho interesse', 'quanto custa?', 'agora não', 'sim, pode mandar', '']) expect(isContatoErrado(t), t).toBe(false);
  });
});
