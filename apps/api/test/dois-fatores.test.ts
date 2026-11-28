import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codigoNoPasso } from '../src/core/totp';
import { bearer, createTestApp, signup, TEST_ORIGIN, TEST_PASSWORD, type TestApp } from './helpers';

const codigoAgora = (segredo: string) => codigoNoPasso(segredo, Math.floor(Date.now() / 30_000));

describe('verificação em duas etapas e troca de senha', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });

  const login = (email: string, password: string, totpCode?: string) =>
    t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: TEST_ORIGIN },
      remoteAddress: `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
      payload: { email, password, ...(totpCode ? { totpCode } : {}) },
    });

  it('liga com o primeiro código certo; o login passa a pedir o código; recuperação vale uma vez', async () => {
    const dono = await signup(t.app);
    const auth = bearer(dono.accessToken);
    const setup = await t.app.inject({ method: 'POST', url: '/api/v1/auth/2fa/setup', headers: auth });
    expect(setup.statusCode, setup.body).toBe(200);
    const { secret, otpauthUrl } = setup.json() as { secret: string; otpauthUrl: string };
    expect(otpauthUrl).toContain(`secret=${secret}`);

    const errado = await t.app.inject({ method: 'POST', url: '/api/v1/auth/2fa/enable', headers: auth, payload: { code: '000000' } });
    expect(errado.statusCode).toBe(422);
    const ligado = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/2fa/enable',
      headers: auth,
      payload: { code: codigoAgora(secret) },
    });
    expect(ligado.statusCode, ligado.body).toBe(200);
    const { recoveryCodes } = ligado.json() as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(8);

    const semCodigo = await login(dono.email, TEST_PASSWORD);
    expect(semCodigo.statusCode).toBe(401);
    expect(semCodigo.json().code).toBe('TOTP_REQUIRED');
    expect((await login(dono.email, TEST_PASSWORD, '123456')).json().code).toBe('TOTP_INVALID');
    expect((await login(dono.email, TEST_PASSWORD, codigoAgora(secret))).statusCode).toBe(200);

    const recuperacao = recoveryCodes[0]!;
    expect((await login(dono.email, TEST_PASSWORD, recuperacao.toUpperCase())).statusCode, 'vale com maiúscula').toBe(200);
    expect((await login(dono.email, TEST_PASSWORD, recuperacao)).statusCode, 'e só uma vez').toBe(401);

    const status = await t.app.inject({ method: 'GET', url: '/api/v1/auth/2fa', headers: auth });
    expect(status.json()).toMatchObject({ enabled: true, recoveryLeft: 7 });

    // desligar pede a senha
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/v1/auth/2fa/disable', headers: auth, payload: { password: 'errada-123' } }))
        .statusCode,
    ).toBe(401);
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/v1/auth/2fa/disable', headers: auth, payload: { password: TEST_PASSWORD } }))
        .statusCode,
    ).toBe(204);
    expect((await login(dono.email, TEST_PASSWORD)).statusCode).toBe(200);
  });

  it('troca a senha com a atual; a senha velha para de valer', async () => {
    const dono = await signup(t.app);
    const auth = bearer(dono.accessToken);
    const errada = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: auth,
      payload: { currentPassword: 'nao-e-essa', newPassword: 'Outra-senha-forte-42' },
    });
    expect(errada.statusCode).toBe(422);
    const trocou = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: auth,
      payload: { currentPassword: TEST_PASSWORD, newPassword: 'Outra-senha-forte-42' },
    });
    expect(trocou.statusCode, trocou.body).toBe(204);
    expect((await login(dono.email, TEST_PASSWORD)).statusCode).toBe(401);
    expect((await login(dono.email, 'Outra-senha-forte-42')).statusCode).toBe(200);
  });
});
