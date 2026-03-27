const { default: YahooFinance } = require('yahoo-finance2');
const NodeCache = require('node-cache');

// Instantiate yahoo-finance2 v3 (now a class)
const yf = new YahooFinance({
  // Suppress the survey notice in logs
  suppressNotices: ['yahooSurvey'],
});

// Cache 5 minutes — reuse results across 15-second frontend polls
const cache = new NodeCache({ stdTTL: 300 });

/**
 * Get a live quote for a symbol using yahoo-finance2 (no API key, no rate limit).
 * Returns: { cmp, change, changePct, prevClose, volume, peRatio, earnings }
 */
const getQuote = async (symbol) => {
  const cacheKey = `quote_${symbol}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  try {
    const result = await yf.quote(symbol);

    const cmp       = result.regularMarketPrice              ?? 0;
    const change    = result.regularMarketChange             ?? 0;
    const changePct = result.regularMarketChangePercent != null
      ? `${result.regularMarketChangePercent.toFixed(2)}%`
      : 'N/A';
    const prevClose = result.regularMarketPreviousClose      ?? 'N/A';
    const volume    = result.regularMarketVolume != null
      ? result.regularMarketVolume.toLocaleString()
      : 'N/A';
    const peRatio   = result.trailingPE != null
      ? result.trailingPE.toFixed(2)
      : 'N/A';
    const earnings  = result.epsTrailingTwelveMonths != null
      ? result.epsTrailingTwelveMonths.toFixed(2)
      : 'N/A';

    const data = { cmp, change, changePct, prevClose, volume, peRatio, earnings };
    cache.set(cacheKey, data);
    console.log(`[Yahoo Finance] ${symbol}: $${cmp} (${changePct})`);
    return data;
  } catch (error) {
    console.error(`[ERROR] ${symbol}:`, error.message);
    // Return zeros so the UI still renders rather than crashing
    return { cmp: 0, change: 0, changePct: 'N/A', prevClose: 'N/A', volume: 'N/A', peRatio: 'N/A', earnings: 'N/A' };
  }
};

module.exports = { getQuote };
