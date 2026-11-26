import { api, captura, criarOficina, enviarOrcamento, expect, test, textoDe } from './helpers';

/**
 * O cliente no celular: a peça que a oficina escolheu mostrar tem o link da
 * loja, e a peça que é por conta dele vem com o aviso "compre por aqui e
 * traga". O que a oficina não marcou não aparece.
 */
test('o cliente vê o link da peça no orçamento', async ({ page }) => {
  const oficina = await criarOficina('lojas-cli', 'LOJ3C45');
  const ordem = await api<{ id: string }>('/work-orders', {
    token: oficina.token,
    payload: {
      customerId: oficina.clienteId,
      vehicleId: oficina.veiculoId,
      items: [
        { type: 'SERVICE', serviceId: oficina.servicoId },
        {
          type: 'PART',
          description: 'Disco de freio dianteiro',
          unitPriceCents: 32_000,
          sourcing: 'TO_ORDER',
          offerUrl: 'https://produto.mercadolivre.com.br/MLB-1111111111-disco',
          offerVisibleToCustomer: true,
        },
        {
          type: 'PART',
          description: 'Pastilha (link só da oficina)',
          unitPriceCents: 18_000,
          sourcing: 'TO_ORDER',
          offerUrl: 'https://produto.mercadolivre.com.br/MLB-2222222222-segredo',
        },
        {
          type: 'PART',
          description: 'Amortecedor dianteiro',
          unitPriceCents: 0,
          sourcing: 'CUSTOMER_PROVIDED',
          offerUrl: 'https://shopee.com.br/amortecedor-i.9.9',
          offerVisibleToCustomer: true,
        },
      ],
    },
  });
  const orcamento = await enviarOrcamento(oficina, ordem.id);
  await page.goto(orcamento.publicUrl);
  await expect(page.getByRole('heading', { name: 'Orçamento para seu veículo', exact: true })).toBeVisible();

  const ver = page.getByRole('link', { name: 'Ver esta peça no Mercado Livre ↗' });
  await expect(ver).toHaveAttribute('href', 'https://produto.mercadolivre.com.br/MLB-1111111111-disco');
  await expect(ver).toHaveAttribute('rel', /noopener/);

  await expect(page.getByText('Esta peça é por sua conta')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Comprar na Shopee ↗' })).toHaveAttribute('href', 'https://shopee.com.br/amortecedor-i.9.9');

  const corpo = await textoDe(page.locator('body'));
  expect(corpo).not.toContain('MLB-2222222222');
  expect(await page.locator('a[href*="MLB-2222222222"]').count()).toBe(0);

  // tocar no link não marca/desmarca o item
  const caixas = page.getByRole('checkbox');
  const marcadas = async () => Promise.all((await caixas.all()).map((caixa) => caixa.isChecked()));
  const antes = await marcadas();
  await page.getByText('Esta peça é por sua conta').click();
  const depois = await marcadas();
  expect(depois).toEqual(antes);

  await captura(page, 'lojas-06-cliente');
});
