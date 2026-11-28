import { describe, expect, it } from 'vitest';
import { lerNotaDoFornecedor, NotaInvalidaError, unidadeDaNota } from './nfe-xml';

const NOTA = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe35261112345678000199550010000045671000045671" versao="4.00">
    <ide><cUF>35</cUF><serie>1</serie><nNF>4567</nNF><dhEmi>2026-11-25T10:30:00-03:00</dhEmi></ide>
    <emit><CNPJ>12345678000199</CNPJ><xNome>AUTO PECAS SILVA &amp; FILHOS LTDA</xNome><xFant>Silva Peças</xFant></emit>
    <det nItem="1">
      <prod><cProd>BKR6E</cProd><cEAN>4549285007311</cEAN><xProd>VELA DE IGNICAO NGK</xProd><NCM>85111000</NCM>
        <CFOP>5102</CFOP><uCom>UN</uCom><qCom>4.0000</qCom><vUnCom>22.5000</vUnCom><vProd>90.00</vProd><vDesc>2.00</vDesc></prod>
      <imposto><IPI><IPITrib><vIPI>4.00</vIPI></IPITrib></IPI></imposto>
    </det>
    <det nItem="2">
      <prod><cProd>PSL-123</cProd><cEAN>SEM GTIN</cEAN><xProd>PASTILHA FREIO DIANT</xProd><NCM>68138110</NCM>
        <uCom>JG</uCom><qCom>1.0000</qCom><vProd>120.00</vProd></prod>
      <imposto><ICMS><ICMS10><vICMSST>6.50</vICMSST></ICMS10></ICMS></imposto>
    </det>
    <total><ICMSTot><vFrete>15.00</vFrete><vNF>233.50</vNF></ICMSTot></total>
    <cobr><dup><nDup>001</nDup><dVenc>2026-12-25</dVenc><vDup>116.75</vDup></dup>
          <dup><nDup>002</nDup><dVenc>2027-01-24</dVenc><vDup>116.75</vDup></dup></cobr>
  </infNFe></NFe>
</nfeProc>`;

describe('XML da NF-e do fornecedor', () => {
  it('lê fornecedor, itens com o custo de verdade, frete e duplicatas', () => {
    const nota = lerNotaDoFornecedor(NOTA);
    expect(nota).toMatchObject({
      numero: '4567',
      serie: '1',
      emissao: '2026-11-25',
      chave: '35261112345678000199550010000045671000045671',
      fornecedor: { cnpj: '12345678000199', nome: 'AUTO PECAS SILVA & FILHOS LTDA', fantasia: 'Silva Peças' },
      freteCents: 1500,
      totalCents: 23350,
    });
    // vela: 90 − 2 de desconto + 4 de IPI = 92 por 4 → 23,00 cada
    expect(nota.itens[0]).toMatchObject({
      codigo: 'BKR6E',
      ean: '4549285007311',
      quantidadeMilli: 4000,
      totalCents: 9200,
      custoUnitarioCents: 2300,
      ncm: '85111000',
    });
    // pastilha: 120 + 6,50 de ST, sem GTIN
    expect(nota.itens[1]).toMatchObject({ ean: null, unidade: 'JG', totalCents: 12650, custoUnitarioCents: 12650 });
    expect(nota.duplicatas.map((d) => d.vencimento)).toEqual(['2026-12-25', '2027-01-24']);
  });

  it('PDF ou XML qualquer não passa como nota', () => {
    expect(() => lerNotaDoFornecedor('<html>DANFE</html>')).toThrow(NotaInvalidaError);
  });

  it('unidade da nota vira a do cadastro', () => {
    expect(unidadeDaNota('PC')).toBe('UN');
    expect(unidadeDaNota('jogo')).toBe('JG');
    expect(unidadeDaNota('LT')).toBe('L');
  });
});
