import { abrirOS, api, captura, criarOficina, entrarNoPainel, expect, test, textoDe } from './helpers';

const ANUNCIO = 'https://produto.mercadolivre.com.br/MLB-3456789012-pastilha-freio-dianteira-gol';

interface Item {
  id: string;
  type: string;
  description: string;
  offerUrl: string | null;
  offerVisibleToCustomer: boolean;
  unitCostCents: number | null;
}

/**
 * A oficina não tem a peça: acha no Mercado Livre, guarda o link no item da OS
 * (com o custo, para a margem) e marca para o cliente ver no orçamento. Depois,
 * na pesquisa de peças, o anúncio salvo disputa o comparador.
 */
test('o link da peça do Mercado Livre na OS e no comparador', async ({ page }) => {
  const oficina = await criarOficina('lojas', 'LOJ1A23');
  const ordem = await api<{ id: string; number: number }>('/work-orders', {
    token: oficina.token,
    payload: {
      customerId: oficina.clienteId,
      vehicleId: oficina.veiculoId,
      complaint: 'Barulho ao frear',
      items: [{ type: 'PART', description: 'Pastilha de freio dianteira', unitPriceCents: 18_000, sourcing: 'TO_ORDER' }],
    },
  });
  await entrarNoPainel(page, oficina.email);

  await test.step('o botão do item abre as lojas já buscando a peça e o carro', async () => {
    await page.goto(`/ordens/${ordem.number}`);
    await page.getByRole('button', { name: 'Link da peça na loja online: Pastilha de freio dianteira' }).click();
    await expect(page.getByRole('heading', { name: 'Link da peça na loja online' })).toBeVisible();

    const ml = page.getByRole('link', { name: /no Mercado Livre \(abre em outra aba\)/ });
    await expect(ml).toHaveAttribute('href', /lista\.mercadolivre\.com\.br\/pastilha-de-freio-dianteira-gol-2012_OrderId_PRICE/);
    await expect(ml).toHaveAttribute('target', '_blank');
    await expect(page.getByRole('link', { name: /na Shopee \(abre em outra aba\)/ })).toBeVisible();
    await captura(page, 'lojas-01-dialogo-vazio');
  });

  await test.step('colar o texto do "compartilhar": o sistema reconhece a loja', async () => {
    await page.getByLabel('Link do anúncio').fill(`Olha essa no Mercado Livre! ${ANUNCIO}`);
    await expect(page.getByText('Anúncio do Mercado Livre reconhecido')).toBeVisible();
    await page.getByLabel('Quanto custa no anúncio (com frete)').fill('99,90');
    await page.getByLabel(/Mostrar o link no orçamento do cliente/).check();
    await captura(page, 'lojas-02-dialogo-preenchido');
    await page.getByRole('button', { name: 'Guardar link', exact: true }).click();
    await expect(page.getByText('Link da peça guardado.')).toBeVisible();
  });

  await test.step('o item mostra o anúncio e que o cliente vê', async () => {
    const linha = page.getByRole('listitem').filter({ hasText: 'Pastilha de freio dianteira' });
    await expect(linha.getByRole('link', { name: /Anúncio no Mercado Livre/ })).toHaveAttribute('href', ANUNCIO);
    expect(await textoDe(linha)).toContain('o cliente vê no orçamento');
    await captura(page, 'lojas-03-item-com-link');

    const os = await api<{ items: Item[] }>(`/work-orders/${ordem.number}`, { token: oficina.token });
    expect(os.items[0]).toMatchObject({ offerUrl: ANUNCIO, offerVisibleToCustomer: true, unitCostCents: 9_990 });
  });

  await test.step('na pesquisa de peças: lojas online e anúncio salvo no comparador', async () => {
    await page.goto(`/pesquisa-de-pecas?os=${ordem.number}`);
    await page.getByLabel('O que você procura').fill('amortecedor');
    await page.getByRole('button', { name: 'Pesquisar', exact: true }).click();
    await expect(page.getByText('Não tem na prateleira? Procure nas lojas online')).toBeVisible();
    await expect(page.getByRole('link', { name: /no Mercado Livre \(abre em outra aba\)/ })).toHaveAttribute(
      'href',
      /amortecedor-gol-2012/,
    );
    await captura(page, 'lojas-04-pesquisa-sem-estoque');

    await page.getByRole('button', { name: 'Salvar anúncio que achei' }).click();
    await page.getByLabel('Link do anúncio').fill('https://shopee.com.br/amortecedor-dianteiro-gol-i.123.456');
    await page.getByLabel('Que peça é').fill('Amortecedor dianteiro Gol G5 Cofap');
    await page.getByLabel('Preço').fill('189,90');
    await page.getByLabel('Frete').fill('25,00');
    await page.getByLabel('Chega em').fill('5');
    await page.getByRole('button', { name: 'Salvar anúncio', exact: true }).click();

    await expect(page.getByText('Anúncio da Shopee salvo: R$ 214,90 com frete.')).toBeVisible();
    const oferta = page.getByRole('listitem').filter({ hasText: 'Amortecedor dianteiro Gol G5 Cofap' });
    await expect(oferta.getByText('Loja online')).toBeVisible();
    await expect(oferta.getByRole('link', { name: /Abrir o anúncio/ })).toHaveAttribute('href', /shopee\.com\.br/);
    await captura(page, 'lojas-05-anuncio-no-comparador');
  });

  await test.step('a oferta vira item da OS com o link', async () => {
    const oferta = page.getByRole('listitem').filter({ hasText: 'Amortecedor dianteiro Gol G5 Cofap' });
    await oferta.getByRole('button', { name: 'Adicionar à OS' }).click();
    await page.getByLabel(/Mostrar o link do anúncio no orçamento do cliente/).check();
    await page.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await expect(page.getByText(`Peça adicionada à OS nº ${ordem.number}.`)).toBeVisible();

    const os = await api<{ items: Item[] }>(`/work-orders/${ordem.number}`, { token: oficina.token });
    const amortecedor = os.items.find((item) => item.description.startsWith('Amortecedor'));
    expect(amortecedor).toMatchObject({
      offerUrl: 'https://shopee.com.br/amortecedor-dianteiro-gol-i.123.456',
      offerVisibleToCustomer: true,
      unitCostCents: 21_490,
    });
  });
});

// o fluxo "do outro lado" usa a mesma OS montada por API
test('a OS sem link continua igual', async ({ page }) => {
  const oficina = await criarOficina('lojas-sem', 'LOJ2B34');
  const ordem = await abrirOS(oficina);
  await entrarNoPainel(page, oficina.email);
  await page.goto(`/ordens/${ordem.number}`);
  await expect(page.getByRole('link', { name: /Anúncio no/ })).toHaveCount(0);
  // serviço não tem botão de link: só peça
  await expect(page.getByRole('button', { name: /Link da peça na loja online: Troca de pastilhas/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Link da peça na loja online: Pastilha de freio/ })).toBeVisible();
});
