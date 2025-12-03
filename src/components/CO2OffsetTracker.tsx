/* eslint-disable react-hooks/exhaustive-deps */
import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Progress } from '@/components/ui/progress';
import { 
  Leaf, 
  DollarSign, 
  TrendingUp, 
  RefreshCw,
  ExternalLink,
  Coins,
  Target
} from 'lucide-react';

import { getVaultAnalytics } from '@/lib/defindex-service';
import { getAccountBalances } from '@/lib/stellar';
import { useWallet } from '@/hooks/useWallet';

import { fetchCarbonQuote } from '@/lib/stellarcarbon-utils';
import type { CarbonQuoteResponse } from '@stellarcarbon/sc-sdk';

import { getXlmRateWithFallback } from '@/lib/fx';
import { useFiatCurrency } from '@/contexts/FiatCurrencyContext';
import { useFiatConversion } from '@/hooks/useFiatConversion';
import { formatFiatAmount as fallbackFormatFiatAmount } from '@/lib/fiat-currencies';

interface CO2OffsetData {
  feeReceiver: string;
  currentBalanceXlm: number;
  totalFeesCollectedXlm: number;
  feesAvailableForCO2Xlm: number;
  lastCollection: Date | null;

  xlmFiat?: number;
  carbonUsdPerKg?: number;
  carbonFiatPerKg?: number;

  carbonOffsetPotentialTons: number;
  targetAmountXlm: number;

  currentBalanceFiat: number;
  targetAmountFiat: number;
  feesAvailableForCO2Fiat: number;
  totalFeesCollectedFiat: number;
}

interface CO2OffsetTrackerProps {
  className?: string;
}

const TARGET_CO2_TONS = 10;

export const CO2OffsetTracker: React.FC<CO2OffsetTrackerProps> = ({ className }) => {
  const { address } = useWallet();

  const { getCurrentCurrency, quoteCurrency } = useFiatCurrency();
  const { formatFiatAmount: formatWithHook } = useFiatConversion();
  const currentCurrency = getCurrentCurrency();

  const [co2Data, setCo2Data] = useState<CO2OffsetData | null>(null);
  const [quote, setQuote] = useState<CarbonQuoteResponse | null>(null);
  const [xlmFiat, setXlmFiat] = useState<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadingRates, setLoadingRates] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const formatFiat = (value: number | undefined | null) => {
    if (value == null || !Number.isFinite(value)) return '—';
    try {
      return formatWithHook(value);
    } catch {
      return fallbackFormatFiatAmount(value, currentCurrency);
    }
  };

  const loadPricing = async () => {
    setLoadingRates(true);
    try {
      const [q, xlmRate] = await Promise.all([
        fetchCarbonQuote(),
        getXlmRateWithFallback(quoteCurrency),
      ]);
      setQuote(q);
      setXlmFiat(xlmRate || null);
    } catch (e) {
      console.warn('Pricing load failed:', e);
    } finally {
      setLoadingRates(false);
    }
  };

  const carbonUsdPerKg = useMemo(() => {
    if (!quote?.average_price) return undefined;
    const v = parseFloat(quote.average_price);
    return Number.isFinite(v) && v > 0 ? v : undefined;
  }, [quote]);

  const [xlmUsd, setXlmUsd] = useState<number | null>(null);
  useEffect(() => {
    (async () => {
      try {
        const usd = await getXlmRateWithFallback('USD');
        setXlmUsd(usd || null);
      } catch {
        setXlmUsd(null);
      }
    })();
  }, []);

  const carbonFiatPerKg = useMemo(() => {
    if (!carbonUsdPerKg || !xlmFiat || !xlmUsd) return undefined;
    const usdToFiat = xlmFiat / xlmUsd;
    return carbonUsdPerKg * usdToFiat;
  }, [carbonUsdPerKg, xlmFiat, xlmUsd]);

  const loadCO2Data = async () => {
    try {
      setLoading(true);
      setError(null);

      // ✅ Fee receiver STRICTLY from env; no fallback.
      const feeReceiver = (import.meta.env.VITE_FEE_RECEIVER_ADDRESS as string | undefined)?.trim();
      if (!feeReceiver) {
        setError('Missing VITE_FEE_RECEIVER_ADDRESS environment variable.');
        setCo2Data(null);
        return;
      }

      // XLM balance of fee receiver
      let currentBalanceXlm = 0;
      try {
        const balances = await getAccountBalances(feeReceiver);
        const native = balances.find(b => b.asset_type === 'native')?.balance || '0';
        currentBalanceXlm = parseFloat(native);
      } catch (err) {
        console.warn('Failed to fetch fee receiver balance:', err);
        currentBalanceXlm = 0;
      }

      // Vault analytics (optional)
      let totalFeesCollectedXlm = 0;
      let feesAvailableForCO2Xlm = currentBalanceXlm;
      try {
        const analytics = await getVaultAnalytics('testnet');
        const feeData = analytics.feeData;
        totalFeesCollectedXlm = parseFloat(feeData.totalFeesCollected) || 0;
        feesAvailableForCO2Xlm = parseFloat(feeData.feesAvailableForCO2) || currentBalanceXlm;
      } catch {
        // fine: analytics might not be present yet
      }

      const _xlmFiat = xlmFiat ?? 0;
      const _carbonFiatPerKg = carbonFiatPerKg ?? 0;
      const _carbonUsdPerKg = carbonUsdPerKg ?? 0;

      const carbonOffsetPotentialTons =
        _xlmFiat > 0 && _carbonFiatPerKg > 0
          ? (currentBalanceXlm * _xlmFiat) / (_carbonFiatPerKg * 1000)
          : 0;

      const targetFiat = _carbonFiatPerKg > 0 ? TARGET_CO2_TONS * 1000 * _carbonFiatPerKg : 0;
      const targetAmountXlm = _xlmFiat > 0 ? targetFiat / _xlmFiat : 0;

      const currentBalanceFiat = currentBalanceXlm * _xlmFiat;
      const feesAvailableForCO2Fiat = feesAvailableForCO2Xlm * _xlmFiat;
      const totalFeesCollectedFiat = totalFeesCollectedXlm * _xlmFiat;

      setCo2Data({
        feeReceiver,
        currentBalanceXlm,
        totalFeesCollectedXlm,
        feesAvailableForCO2Xlm,
        lastCollection: null,

        xlmFiat: _xlmFiat || undefined,
        carbonUsdPerKg: _carbonUsdPerKg || undefined,
        carbonFiatPerKg: _carbonFiatPerKg || undefined,

        carbonOffsetPotentialTons,
        targetAmountXlm,

        currentBalanceFiat,
        targetAmountFiat: targetFiat,
        feesAvailableForCO2Fiat,
        totalFeesCollectedFiat,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load CO₂ offset data';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPricing();
  }, [quoteCurrency]);

  useEffect(() => {
    loadCO2Data();
    const interval = setInterval(loadCO2Data, 30000);
    return () => clearInterval(interval);
  }, [address, xlmFiat, carbonUsdPerKg, carbonFiatPerKg]);

  const getProgressPercentage = (): number => {
    if (!co2Data || !co2Data.targetAmountXlm || co2Data.targetAmountXlm <= 0) return 0;
    return Math.min((co2Data.currentBalanceXlm / co2Data.targetAmountXlm) * 100, 100);
  };

  const canPurchaseOffset = (): boolean => {
    return !!co2Data && co2Data.currentBalanceXlm >= (co2Data.targetAmountXlm || Infinity);
  };

  const openStellarExpert = () => {
    if (co2Data?.feeReceiver) {
      window.open(
        `https://stellar.expert/explorer/testnet/account/${co2Data.feeReceiver}`,
        '_blank'
      );
    }
  };

  const formatNumber = (value: number): string => {
    if (!Number.isFinite(value)) return '0';
    if (value >= 1_000_000) return (value / 1_000_000).toFixed(2) + 'M';
    if (value >= 1_000) return (value / 1_000).toFixed(2) + 'K';
    return value.toFixed(7);
  };

  if (loading || loadingRates) {
    return (
      <div className={`space-y-6 ${className}`}>
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-48" />
          </CardHeader>
          <CardContent className="space-y-4">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-4 w-24" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className={className}>
        <Alert variant="destructive">
          <Leaf className="h-4 w-4" />
          <AlertDescription>
            {error}
            <Button 
              variant="outline" 
              size="sm" 
              className="ml-2"
              onClick={() => { loadPricing(); loadCO2Data(); }}
            >
              <RefreshCw className="h-4 w-4 mr-1" />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!co2Data) {
    return (
      <div className={className}>
        <Alert>
          <Leaf className="h-4 w-4" />
          <AlertDescription>No CO₂ offset data available</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className={`space-y-6 ${className}`}>
      {/* Main CO2 Offset Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Leaf className="h-5 w-5 text-green-500" />
            Carbon Offset Fund
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Live pricing summary (fiat-aware) */}
          <div className="grid grid-cols-2 gap-4">
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-xs text-muted-foreground uppercase">CARBON Price</div>
              <div className="text-lg font-semibold">
                {co2Data.carbonFiatPerKg
                  ? `${formatFiat(co2Data.carbonFiatPerKg)}`
                  : '—'} <span className="text-xs text-muted-foreground">/ kg</span>
              </div>
            </div>
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-xs text-muted-foreground uppercase">XLM Price</div>
              <div className="text-lg font-semibold">
                {co2Data.xlmFiat ? formatFiat(co2Data.xlmFiat) : '—'} <span className="text-xs text-muted-foreground">/ XLM</span>
              </div>
            </div>
          </div>

          {/* Progress towards target */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Progress to Next Offset Purchase</span>
              <span className="text-sm text-muted-foreground">
                {formatNumber(co2Data.currentBalanceXlm)} XLM
                {' · '}
                {formatFiat(co2Data.currentBalanceFiat)} / {formatFiat(co2Data.targetAmountFiat)}
              </span>
            </div>
            <Progress value={getProgressPercentage()} className="h-2" />
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">
                {co2Data.carbonOffsetPotentialTons.toFixed(2)} tons CO₂ potential
              </span>
              <span className="text-muted-foreground">
                Target: {TARGET_CO2_TONS} tons CO₂
              </span>
            </div>
          </div>

          {/* Current Status */}
          <div className="grid grid-cols-2 gap-4">
            <div className="text-center p-4 bg-muted rounded-lg">
              <div className="text-2xl font-bold text-green-600">
                {formatNumber(co2Data.currentBalanceXlm)}
              </div>
              <div className="text-sm text-muted-foreground">
                XLM Available ({formatFiat(co2Data.currentBalanceFiat)})
              </div>
            </div>
            <div className="text-center p-4 bg-muted rounded-lg">
              <div className="text-2xl font-bold text-blue-600">
                {co2Data.carbonOffsetPotentialTons.toFixed(2)}
              </div>
              <div className="text-sm text-muted-foreground">Tons CO₂</div>
            </div>
          </div>

          {/* Action Button */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {canPurchaseOffset() ? (
                <Badge variant="default" className="bg-green-500">
                  <Target className="h-3 w-3 mr-1" />
                  Ready to Offset
                </Badge>
              ) : (
                <Badge variant="outline">
                  <Coins className="h-3 w-3 mr-1" />
                  Collecting Funds
                </Badge>
              )}
            </div>
            <Button 
              variant="outline" 
              size="sm"
              onClick={openStellarExpert}
              disabled={!co2Data.feeReceiver}
            >
              <ExternalLink className="h-4 w-4 mr-1" />
              View on Explorer
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Fee Collection Details */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <DollarSign className="h-5 w-5" />
            Fee Collection Details
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">Total Fees Collected</p>
              <p className="text-lg font-semibold">
                {formatNumber(co2Data.totalFeesCollectedXlm)} XLM · {formatFiat(co2Data.totalFeesCollectedFiat)}
              </p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Available for CO₂</p>
              <p className="text-lg font-semibold text-green-600">
                {formatNumber(co2Data.feesAvailableForCO2Xlm)} XLM · {formatFiat(co2Data.feesAvailableForCO2Fiat)}
              </p>
            </div>
          </div>

          <div>
            <p className="text-sm font-medium text-muted-foreground">Fee Receiver Address</p>
            <p className="text-sm font-mono bg-muted p-2 rounded break-all">
              {co2Data.feeReceiver}
            </p>
          </div>

          <div>
            <p className="text-sm font-medium text-muted-foreground">Last Collection</p>
            <p className="text-sm">
              {co2Data.lastCollection ? 
                co2Data.lastCollection.toLocaleDateString() : 
                'No collections yet'
              }
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Environmental Impact */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" />
            Environmental Impact
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert>
            <Leaf className="h-4 w-4" />
            <AlertDescription>
              <strong>Carbon Neutrality Goal:</strong> Vault fees are collected and swapped into CARBON,
              then sunk to offset emissions via StellarCarbon.
            </AlertDescription>
          </Alert>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="text-center p-4 border rounded-lg">
              <div className="text-2xl font-bold text-green-600">
                {co2Data.carbonOffsetPotentialTons.toFixed(2)}
              </div>
              <div className="text-sm text-muted-foreground">Tons CO₂ Offset Potential</div>
            </div>
            <div className="text-center p-4 border rounded-lg">
              <div className="text-2xl font-bold text-blue-600">
                {(co2Data.carbonOffsetPotentialTons * 0.5).toFixed(1)}
              </div>
              <div className="text-sm text-muted-foreground">Equivalent Trees Planted</div>
            </div>
            <div className="text-center p-4 border rounded-lg">
              <div className="text-2xl font-bold text-purple-600">
                {(co2Data.carbonOffsetPotentialTons * 1.55).toFixed(1)}
              </div>
              <div className="text-sm text-muted-foreground">Metric Tons CO₂e Saved</div>
            </div>
          </div>

          <div className="space-y-4 text-sm text-muted-foreground">
            <p>
              <strong>How it works:</strong> Fees accrue in the fee-receiver account. When the XLM balance
              reaches the target (worth ~{TARGET_CO2_TONS} tons CO₂ at current prices), funds are swapped to
              CARBON and sunk via StellarCarbon.
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-center">
        <Button onClick={() => { loadPricing(); loadCO2Data(); }} variant="outline">
          <RefreshCw className="h-4 w-4 mr-2" />
          Refresh CO₂ Data
        </Button>
      </div>
    </div>
  );
};
