const express = require('express');
const router = express.Router();
const stockService = require('../services/stockService');

// ─── Fixed list of live-price symbols ─────────────────────────────────────
const SYMBOLS = ['NVDA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN'];
let extraSymbols = [];

// ─── Sector metadata (used by enrich + meta endpoints) ────────────────────
const SECTOR_MAP = {
  NVDA: { name: 'NVIDIA Corp.',   sector: 'Technology',          exchange: 'NASDAQ' },
  AAPL: { name: 'Apple Inc.',     sector: 'Technology',          exchange: 'NASDAQ' },
  MSFT: { name: 'Microsoft Corp.',sector: 'Technology',          exchange: 'NASDAQ' },
  GOOGL:{ name: 'Alphabet Inc.',  sector: 'Communication Svcs',  exchange: 'NASDAQ' },
  AMZN: { name: 'Amazon.com Inc.',sector: 'Consumer Cyclical',   exchange: 'NASDAQ' },
  TSLA: { name: 'Tesla Inc.',     sector: 'Consumer Cyclical',   exchange: 'NASDAQ' },
  META: { name: 'Meta Platforms', sector: 'Communication Svcs',  exchange: 'NASDAQ' },
  JPM:  { name: 'JPMorgan Chase', sector: 'Financials',          exchange: 'NYSE'   },
  WMT:  { name: 'Walmart Inc.',   sector: 'Consumer Staples',    exchange: 'NYSE'   },
  NFLX: { name: 'Netflix Inc.',   sector: 'Communication Svcs',  exchange: 'NASDAQ' },
};

// ─── GET /api/portfolio ───────────────────────────────────────────────────
// Fetch live price for every symbol. Sequential with delay to respect
// Alpha Vantage free-tier rate limit (5 req/min = 1 req / 12 s)
router.get('/', async (req, res) => {
  const allSymbols = [...SYMBOLS, ...extraSymbols];

  try {
    const quotes = await Promise.all(allSymbols.map(symbol => stockService.getQuote(symbol)));
    const results = allSymbols.map((symbol, i) => ({
      symbol,
      cmp:       quotes[i].cmp,
      change:    quotes[i].change,
      changePct: quotes[i].changePct,
      prevClose: quotes[i].prevClose,
      volume:    quotes[i].volume,
    }));

    res.json({ success: true, data: results });
  } catch (error) {
    console.error('[GET /portfolio] Error:', error.message);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
});

// ─── POST /api/portfolio/enrich ────────────────────────────────────────────
// Body: [{ symbol, buyPrice, qty, name?, sector?, exchange? }]
// Returns enriched entries with live CMP + investment/gain-loss calculations
router.post('/enrich', async (req, res) => {
  const entries = req.body;
  if (!Array.isArray(entries) || entries.length === 0)
    return res.json({ success: true, data: [], summary: { totalInvestment: 0, totalPresentValue: 0, totalGainLoss: 0, totalReturnPct: 0 } });

  try {
    // Fetch all quotes in parallel — yahoo-finance2 has no rate limit
    const quotes = await Promise.all(entries.map(e => stockService.getQuote(e.symbol)));

    const enriched = entries.map((entry, i) => {
      const { symbol, buyPrice, qty } = entry;
      const quote        = quotes[i];
      const cmp          = quote.cmp || 0;
      const investment   = buyPrice * qty;
      const presentValue = cmp * qty;
      const gainLoss     = presentValue - investment;
      const meta = SECTOR_MAP[symbol] || { name: symbol, sector: 'Other', exchange: 'N/A' };
      return {
        symbol,
        name:          entry.name     || meta.name,
        sector:        entry.sector   || meta.sector,
        exchange:      entry.exchange || meta.exchange,
        purchasePrice: buyPrice,
        quantity:      qty,
        cmp, change: quote.change, changePct: quote.changePct,
        prevClose: quote.prevClose, volume: quote.volume,
        peRatio: quote.peRatio, earnings: quote.earnings,
        investment, presentValue, gainLoss, portfolioPercent: 0,
      };
    });

    const totalInvestment   = enriched.reduce((s, e) => s + e.investment, 0);
    const totalPresentValue = enriched.reduce((s, e) => s + e.presentValue, 0);
    const totalGainLoss     = totalPresentValue - totalInvestment;
    const totalReturnPct    = totalInvestment > 0 ? (totalGainLoss / totalInvestment) * 100 : 0;
    enriched.forEach(e => {
      e.portfolioPercent = totalInvestment > 0 ? (e.investment / totalInvestment) * 100 : 0;
    });

    res.json({ success: true, data: enriched, summary: { totalInvestment, totalPresentValue, totalGainLoss, totalReturnPct } });
  } catch (err) {
    console.error('[POST /enrich] Error:', err.message);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
});

// ─── GET /api/portfolio/meta/:symbol ──────────────────────────────────────
router.get('/meta/:symbol', (req, res) => {
  const sym = req.params.symbol.toUpperCase();
  res.json({ success: true, data: { symbol: sym, ...(SECTOR_MAP[sym] || { name: sym, sector: 'Other', exchange: 'N/A' }) } });
});

// ─── POST /api/portfolio/symbol — add a symbol to the live-price grid ─────
router.post('/symbol', async (req, res) => {
  const { symbol } = req.body;
  if (!symbol)
    return res.status(400).json({ success: false, message: 'symbol is required' });

  const sym = symbol.trim().toUpperCase();
  if ([...SYMBOLS, ...extraSymbols].includes(sym))
    return res.status(400).json({ success: false, message: `${sym} is already tracked` });

  // Validate that Alpha Vantage has a live price for it
  const quote = await stockService.getQuote(sym).catch(() => null);
  if (!quote || quote.cmp === 0)
    return res.status(400).json({ success: false, message: `No live price found for "${sym}"` });

  extraSymbols.push(sym);
  res.json({ success: true, message: `${sym} added`, data: { symbol: sym, ...quote } });
});

// ─── DELETE /api/portfolio/symbol/:symbol — remove a tracked symbol ────────
router.delete('/symbol/:symbol', (req, res) => {
  const sym = req.params.symbol.toUpperCase();
  if (SYMBOLS.includes(sym))
    return res.status(400).json({ success: false, message: `${sym} is a core symbol and cannot be removed` });

  const before = extraSymbols.length;
  extraSymbols = extraSymbols.filter(s => s !== sym);
  if (extraSymbols.length === before)
    return res.status(404).json({ success: false, message: `${sym} not found` });

  res.json({ success: true, message: `${sym} removed` });
});

// ─── GET /api/portfolio/stock/:symbol — single live quote ─────────────────
router.get('/stock/:symbol', async (req, res) => {
  const symbol = req.params.symbol.toUpperCase();
  try {
    const quote = await stockService.getQuote(symbol);
    res.json({ success: true, data: { symbol, ...quote } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server Error' });
  }
});

module.exports = router;
