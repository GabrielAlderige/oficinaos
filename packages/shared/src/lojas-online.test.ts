import { describe, expect, it } from 'vitest';
import {
  codigoDoAnuncioMercadoLivre,
  linkDeBuscaNaLoja,
  lojaDoLink,
  nomeDaLojaDoLink,
  normalizarLinkDeOferta,
  termoDeBuscaDaPeca,
} from './lojas-online';
import { linkDeOfertaSchema } from './schemas/common';

describe('termo de busca da peça', () => {
  it('junta a peça, o modelo e o ano, sem o resto da versão', () => {
    expect(
      termoDeBuscaDaPeca({
        description: 'Pastilha de freio dianteira',
        vehicle: { make: 'Volkswagen', model: 'Gol 1.6 MSI Trendline', yearModel: 2015 },
      }),
    ).toBe('Pastilha de freio dianteira Gol 2015');
  });

  it('com código do fabricante, o código vai na frente', () => {
    expect(termoDeBuscaDaPeca({ description: 'Filtro de óleo', partCode: 'PSL55' })).toBe('PSL55 Filtro de óleo');
  });

  it('modelo curto leva a marca junto', () => {
    expect(
      termoDeBuscaDaPeca({ description: 'Amortecedor', vehicle: { make: 'Citroën', model: 'C3', yearModel: 2012 } }),
    ).toBe('Amortecedor Citroën C3 2012');
  });

  it('modelo de nome próprio vai sozinho, e o ano de fabricação serve quando falta o do modelo', () => {
    expect(
      termoDeBuscaDaPeca({
        description: 'Pastilha de freio',
        vehicle: { make: 'Volkswagen', model: 'Gol', yearModel: null, yearManufacture: 2012 },
      }),
    ).toBe('Pastilha de freio Gol 2012');
    expect(termoDeBuscaDaPeca({ description: 'Vela', vehicle: { make: 'Hyundai', model: 'HB20' } })).toBe('Vela Hyundai HB20');
  });

  it('não repete palavra que a descrição já tem e tira o parêntese', () => {
    expect(
      termoDeBuscaDaPeca({ description: 'Correia dentada Gol (recomendado)', vehicle: { model: 'Gol', yearModel: null } }),
    ).toBe('Correia dentada Gol');
  });
});

describe('link de busca na loja', () => {
  it('Mercado Livre: termo no caminho, sem acento, do menor preço', () => {
    expect(linkDeBuscaNaLoja('mercado_livre', 'Pastilha freio  Gol 2015')).toBe(
      'https://lista.mercadolivre.com.br/pastilha-freio-gol-2015_OrderId_PRICE_NoIndex_True',
    );
    expect(linkDeBuscaNaLoja('mercado_livre', 'Óleo 5W30 Selénia')).toBe(
      'https://lista.mercadolivre.com.br/oleo-5w30-selenia_OrderId_PRICE_NoIndex_True',
    );
  });

  it('as outras lojas recebem o termo codificado', () => {
    expect(linkDeBuscaNaLoja('shopee', 'vela ignição')).toBe(
      'https://shopee.com.br/search?keyword=vela%20igni%C3%A7%C3%A3o&order=asc&sortBy=price',
    );
    expect(linkDeBuscaNaLoja('amazon', 'vela')).toBe('https://www.amazon.com.br/s?k=vela&s=price-asc-rank');
    expect(linkDeBuscaNaLoja('google_shopping', 'vela')).toBe('https://www.google.com/search?tbm=shop&q=vela');
  });
});

describe('link colado pela pessoa', () => {
  it('tira o link do texto do "compartilhar" do aplicativo', () => {
    expect(
      normalizarLinkDeOferta('Olha isso no Mercado Livre! https://produto.mercadolivre.com.br/MLB-3456789012-pastilha.'),
    ).toBe('https://produto.mercadolivre.com.br/MLB-3456789012-pastilha');
  });

  it('aceita link sem https:// e espaço sobrando', () => {
    expect(normalizarLinkDeOferta('  produto.mercadolivre.com.br/MLB-123456789 ')).toBe(
      'https://produto.mercadolivre.com.br/MLB-123456789',
    );
  });

  it('recusa o que não se pode abrir com segurança', () => {
    expect(normalizarLinkDeOferta('javascript:alert(1)')).toBeNull();
    expect(normalizarLinkDeOferta('data:text/html,oi')).toBeNull();
    expect(normalizarLinkDeOferta('https://fulano:senha@loja.com.br/x')).toBeNull();
    expect(normalizarLinkDeOferta('http://localhost:3000/x')).toBeNull();
    expect(normalizarLinkDeOferta('http://192.168.0.1/admin')).toBeNull();
    expect(normalizarLinkDeOferta('pastilha de freio')).toBeNull();
    expect(normalizarLinkDeOferta('')).toBeNull();
    expect(normalizarLinkDeOferta(`https://loja.com.br/${'a'.repeat(2100)}`)).toBeNull();
  });

  it('o schema devolve o link limpo e explica o erro', () => {
    expect(linkDeOfertaSchema.parse('veja: https://shopee.com.br/produto-i.1.2')).toBe('https://shopee.com.br/produto-i.1.2');
    const erro = linkDeOfertaSchema.safeParse('não é link');
    expect(erro.success).toBe(false);
    expect(erro.error?.issues[0]?.message).toMatch(/https:\/\//);
  });
});

describe('de que loja é o anúncio', () => {
  it('reconhece as lojas e os links encurtados do aplicativo', () => {
    expect(lojaDoLink('https://produto.mercadolivre.com.br/MLB-1')).toBe('mercado_livre');
    expect(lojaDoLink('https://meli.la/2abc')).toBe('mercado_livre');
    expect(lojaDoLink('https://s.shopee.com.br/abc')).toBe('shopee');
    expect(lojaDoLink('https://amzn.to/xyz')).toBe('amazon');
    expect(lojaDoLink('https://www.autopecasdobairro.com.br/p/1')).toBe('outra');
    // domínio que só TERMINA parecido não é a loja
    expect(lojaDoLink('https://falsomercadolivre.com.br/x')).toBe('outra');
  });

  it('o nome mostra a loja, ou o site', () => {
    expect(nomeDaLojaDoLink('https://www.amazon.com.br/dp/1')).toBe('Amazon');
    expect(nomeDaLojaDoLink('https://www.autopecasdobairro.com.br/p/1')).toBe('autopecasdobairro.com.br');
  });

  it('lê o código do anúncio do Mercado Livre', () => {
    expect(codigoDoAnuncioMercadoLivre('https://produto.mercadolivre.com.br/MLB-3456789012-pastilha')).toBe('MLB3456789012');
    expect(codigoDoAnuncioMercadoLivre('https://shopee.com.br/x')).toBeNull();
  });
});

describe('preposição da loja', () => {
  it('concorda com a loja', async () => {
    const { naLoja, daLoja } = await import('./lojas-online');
    expect(naLoja('Mercado Livre')).toBe('no Mercado Livre');
    expect(naLoja('Shopee')).toBe('na Shopee');
    expect(daLoja('Amazon')).toBe('da Amazon');
    expect(naLoja('autopecasdobairro.com.br')).toBe('em autopecasdobairro.com.br');
    expect(daLoja('Google Shopping')).toBe('do Google Shopping');
  });
});
