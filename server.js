/**
 * NovaSmoké — Servidor Node.js
 * Integração PIX via Mercado Pago
 *
 * INSTALAÇÃO:
 *   npm install express mercadopago dotenv cors
 *
 * CONFIGURAÇÃO:
 *   Crie um arquivo .env na mesma pasta:
 *   MP_ACCESS_TOKEN=APP_USR-xxxxxxxxxxxxxxxx
 *   PORT=3000
 *   BASE_URL=https://seusite.com   (URL pública para webhook)
 *
 * RODAR:
 *   node server.js
 */

require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const { MercadoPagoConfig, Payment } = require('mercadopago');
const path       = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Mercado Pago ──────────────────────────────────────────
const mp = new MercadoPagoConfig({
  accessToken: process.env.MP_ACCESS_TOKEN,
  options: { timeout: 10000 }
});
const payment = new Payment(mp);

// ── Middleware ────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// Serve o arquivo HTML principal
app.use(express.static(path.join(__dirname)));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'novasmoke.html'));
});

// ── Armazenamento em memória (simples) ───────────────────
// Em produção substitua por banco de dados (SQLite, MongoDB, etc.)
const orders = new Map();

// ── ROTA: Criar pagamento PIX ─────────────────────────────
app.post('/api/pix/create', async (req, res) => {
  try {
    const { total, customer, items } = req.body;

    if (!total || total <= 0) {
      return res.status(400).json({ error: 'Valor inválido' });
    }

    const orderId = 'OR' + Date.now().toString(36).toUpperCase();

    const paymentData = {
      transaction_amount: Number(total.toFixed(2)),
      description: `Pedido NovaSmoké #${orderId}`,
      payment_method_id: 'pix',
      payer: {
        email: customer.email || `${customer.phone.replace(/\D/g, '')}@novasmoke.app`,
        first_name: customer.name.split(' ')[0],
        last_name: customer.name.split(' ').slice(1).join(' ') || 'Cliente',
        identification: {
          type: 'CPF',
          number: '00000000000' // Em produção colete o CPF do cliente
        }
      },
      notification_url: `${process.env.BASE_URL || 'http://localhost:'+PORT}/api/webhook/mp`,
      external_reference: orderId,
      date_of_expiration: new Date(Date.now() + 30 * 60 * 1000).toISOString() // 30 min
    };

    const result = await payment.create({ body: paymentData });

    const pixInfo = result.point_of_interaction?.transaction_data;

    if (!pixInfo) {
      throw new Error('Não foi possível gerar o QR Code PIX');
    }

    // Salva pedido na memória
    orders.set(result.id.toString(), {
      orderId,
      paymentId: result.id,
      status: result.status,
      customer,
      items,
      total,
      createdAt: Date.now()
    });

    return res.json({
      orderId,
      paymentId: result.id,
      status: result.status,
      qrCodeBase64: `data:image/png;base64,${pixInfo.qr_code_base64}`,
      copyPaste: pixInfo.qr_code
    });

  } catch (err) {
    console.error('[PIX CREATE]', err.message);
    return res.status(500).json({
      error: err.message || 'Erro ao criar pagamento PIX'
    });
  }
});

// ── ROTA: Verificar status do pagamento ───────────────────
app.get('/api/pix/status/:paymentId', async (req, res) => {
  try {
    const { paymentId } = req.params;
    const result = await payment.get({ id: paymentId });

    // Atualiza na memória
    const order = orders.get(paymentId.toString());
    if (order) {
      order.status = result.status;
      if (result.status === 'approved') {
        order.paidAt = Date.now();
      }
    }

    return res.json({
      paymentId: result.id,
      status: result.status,         // pending | approved | cancelled | rejected
      statusDetail: result.status_detail,
      orderId: result.external_reference
    });
  } catch (err) {
    console.error('[PIX STATUS]', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// ── ROTA: Webhook Mercado Pago ────────────────────────────
app.post('/api/webhook/mp', async (req, res) => {
  try {
    const { type, data } = req.body;

    if (type === 'payment' && data?.id) {
      const result = await payment.get({ id: data.id });

      const order = orders.get(data.id.toString());
      if (order) {
        order.status = result.status;
        if (result.status === 'approved') {
          order.paidAt = Date.now();
          console.log(`✅ Pedido ${order.orderId} PAGO — R$ ${order.total}`);
        }
      }
    }

    return res.sendStatus(200);
  } catch (err) {
    console.error('[WEBHOOK]', err.message);
    return res.sendStatus(500);
  }
});

// ── ROTA: Listar pedidos (admin interno) ─────────────────
app.get('/api/orders', (req, res) => {
  const list = Array.from(orders.values()).sort((a, b) => b.createdAt - a.createdAt);
  res.json(list);
});

// ── START ─────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 NovaSmoké Server rodando em http://localhost:${PORT}`);
  console.log(`🔑 Token MP: ${process.env.MP_ACCESS_TOKEN ? '✅ configurado' : '❌ FALTANDO — configure no .env'}`);
  console.log(`🌐 Webhook: ${process.env.BASE_URL || '⚠️  BASE_URL não definida no .env'}/api/webhook/mp\n`);
});
