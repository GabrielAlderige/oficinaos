import { api, captura, criarOficina, entrarNoPainel, expect, test } from './helpers';

/**
 * A nota do fornecedor chega por e-mail, em XML. A oficina sobe o arquivo,
 * confere as peças (uma já existe, a outra é nova) e dá a entrada: estoque,
 * custo e conta a pagar com o vencimento da duplicata, sem digitar nada.
 */
// vence no último dia deste mês: a lista do A pagar abre no mês corrente
const hoje = new Date();
const fimDoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
const VENCE = `${fimDoMes.getFullYear()}-${String(fimDoMes.getMonth() + 1).padStart(2, '0')}-${String(fimDoMes.getDate()).padStart(2, '0')}`;

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe35261112345678000199550010000045671000045671" versao="4.00">
<ide><serie>1</serie><nNF>4567</nNF><dhEmi>2026-11-25T10:30:00-03:00</dhEmi></ide>
<emit><CNPJ>11222333000181</CNPJ><xNome>AUTO PECAS SILVA LTDA</xNome><xFant>Silva Pecas</xFant></emit>
<det nItem="1"><prod><cProd>BKR6E</cProd><cEAN>SEM GTIN</cEAN><xProd>VELA DE IGNICAO NGK</xProd><NCM>85111000</NCM><uCom>UN</uCom><qCom>4.0000</qCom><vProd>92.00</vProd></prod><imposto></imposto></det>
<det nItem="2"><prod><cProd>PSL-123</cProd><cEAN>SEM GTIN</cEAN><xProd>PASTILHA FREIO DIANT</xProd><NCM>68138110</NCM><uCom>JG</uCom><qCom>1.0000</qCom><vProd>120.00</vProd></prod><imposto></imposto></det>
<total><ICMSTot><vFrete>0.00</vFrete><vNF>212.00</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>${VENCE}</dVenc><vDup>212.00</vDup></dup></cobr>
</infNFe></NFe></nfeProc>`;

test('a oficina dá entrada na nota do fornecedor pelo XML', async ({ page }) => {
  const oficina = await criarOficina('notaxml', 'NFX1A23');
  // a vela já está cadastrada, com o mesmo código do fabricante da nota
  const vela = await api<{ id: string }>('/parts', {
    token: oficina.token,
    payload: { name: 'Vela de ignição NGK', manufacturerCode: 'BKR6E', salePriceCents: 3500 },
  });
  await entrarNoPainel(page, oficina.email);
  await page.goto('/pecas');

  await test.step('o XML vira a lista da nota, com a peça que já existe reconhecida', async () => {
    await page.getByRole('button', { name: 'Entrada por nota (XML)' }).click();
    await page.getByLabel('Arquivo XML da nota').setInputFiles({
      name: 'nota-4567.xml',
      mimeType: 'text/xml',
      buffer: Buffer.from(XML, 'utf-8'),
    });
    const dialogo = page.getByRole('dialog');
    await expect(dialogo.getByRole('heading', { name: /Nota 4567/ })).toBeVisible();
    await expect(dialogo.getByLabel('Peça do estoque para VELA DE IGNICAO NGK')).toHaveValue(vela.id);
    await expect(dialogo.getByLabel('Peça do estoque para PASTILHA FREIO DIANT')).toHaveValue('nova');
    await expect(dialogo.getByLabel('Vencimento da conta a pagar')).toHaveValue(VENCE);
    await captura(page, 'nota-xml-01-conferencia');
  });

  await test.step('dar entrada põe no estoque e cria a conta a pagar', async () => {
    await page.getByRole('button', { name: 'Dar entrada e criar conta a pagar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 });

    const pecas = await api<{ data: { name: string; quantityOnHand: number }[] }>('/parts?q=&pageSize=20', {
      token: oficina.token,
      method: 'GET',
    });
    const porNome = Object.fromEntries(pecas.data.map((p) => [p.name, p.quantityOnHand]));
    expect(porNome['Vela de ignição NGK']).toBe(4);
    expect(porNome['PASTILHA FREIO DIANT']).toBe(1);

    await page.goto('/financeiro/pagar');
    await expect(page.getByText(/4567/).first()).toBeVisible();
  });
});
