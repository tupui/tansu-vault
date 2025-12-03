/**
 * Carbon User View Component
 * Location: src/components/CarbonUserView.tsx
 * 
 * User-facing component to view carbon offset history and statistics
 */

import React, { useState, useEffect } from 'react';
import { Layout } from '@/components/Layout';
import { Navigation } from '@/components/Navigation';
import { Button } from '@/components/ui/button';
import { useWallet } from '@/hooks/useWallet';
import { 
  fetchSinkHistoryForRecipient, 
  getCarbonStatistics,
  fetchCarbonQuote,
  formatDate,
  exportTransactionsToCSV,
  downloadCSV,
  initializeStellarCarbon
} from '@/lib/stellarcarbon-utils';
import type { CarbonQuoteResponse, SinkTxListResponse } from '@stellarcarbon/sc-sdk';

interface CarbonStats {
  total: number;
  count: number;
  average: number;
  lastDate?: Date;
}

export const CarbonUserView = () => {
  const { address, isConnected } = useWallet();
  const [quote, setQuote] = useState<CarbonQuoteResponse | null>(null);
  const [carbonStats, setCarbonStats] = useState<CarbonStats | null>(null);
  const [txHistory, setTxHistory] = useState<SinkTxListResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch carbon quote on mount
  useEffect(() => {
    const fetchQuote = async () => {
      try {
        initializeStellarCarbon("testnet");
        const quoteData = await fetchCarbonQuote();
        setQuote(quoteData);
      } catch (err) {
        console.error('Failed to fetch carbon quote:', err);
      }
    };

    fetchQuote();
  }, []);

  // Fetch user's carbon offset history when wallet is connected
  useEffect(() => {
    const fetchCarbonHistory = async () => {
      if (!address || !isConnected) return;
      
      setLoading(true);
      setError(null);
      
      try {
        const history = await fetchSinkHistoryForRecipient(address);
        setTxHistory(history);

        if (history) {
          const stats = getCarbonStatistics(history);
          setCarbonStats(stats);
        }
      } catch (err) {
        console.error('Failed to fetch carbon history:', err);
        setError('Failed to fetch carbon offset history.');
      } finally {
        setLoading(false);
      }
    };

    fetchCarbonHistory();
  }, [address, isConnected]);

  const handleExportCSV = () => {
    if (txHistory) {
      const csv = exportTransactionsToCSV(txHistory);
      downloadCSV(csv, `carbon-offset-${address?.substring(0, 8)}.csv`);
    }
  };

  return (
    <Layout>
      <Navigation />
      <div className="pt-20 px-6">
        <div className="container mx-auto max-w-6xl">
          <h1 className="text-3xl font-bold mb-8 text-foreground">Carbon Offsetting</h1>

          {/* Wallet Connection Check */}
          {!isConnected ? (
            <div className="text-center py-12 bg-card rounded-lg border-2 border-border shadow-soft">
              <p className="text-muted-foreground text-lg mb-4">
                Please connect your wallet to view your carbon offset history.
              </p>
              <p className="text-sm text-muted-foreground">
                Your carbon footprint is automatically offset through vault management fees.
              </p>
            </div>
          ) : loading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
              <p className="text-muted-foreground">Loading your carbon history...</p>
            </div>
          ) : (
            <div className="space-y-8">
              {/* Carbon Stats Cards */}
              <div className="grid md:grid-cols-3 gap-6">
                <div className="bg-gradient-to-br from-primary/10 to-accent/10 border-2 border-primary/20 rounded-lg p-6 shadow-soft">
                  <h3 className="text-sm font-medium text-primary mb-2">Total Carbon Offset</h3>
                  <p className="text-3xl font-bold text-foreground">
                    {carbonStats?.total.toFixed(2) || '0.00'} kg
                  </p>
                  <p className="text-xs text-muted-foreground mt-2">
                    CO₂ equivalent removed from atmosphere
                  </p>
                </div>
                
                <div className="bg-gradient-to-br from-accent/10 to-primary/10 border-2 border-accent/20 rounded-lg p-6 shadow-soft">
                  <h3 className="text-sm font-medium text-accent mb-2">Transactions</h3>
                  <p className="text-3xl font-bold text-foreground">
                    {carbonStats?.count || 0}
                  </p>
                  <p className="text-xs text-muted-foreground mt-2">
                    Total offset distributions received
                  </p>
                </div>
                
                <div className="bg-gradient-to-br from-secondary/30 to-primary/10 border-2 border-border rounded-lg p-6 shadow-soft">
                  <h3 className="text-sm font-medium text-primary mb-2">Last Offset</h3>
                  <p className="text-lg font-bold text-foreground">
                    {carbonStats?.lastDate 
                      ? carbonStats.lastDate.toLocaleDateString()
                      : 'Never'
                    }
                  </p>
                  <p className="text-xs text-muted-foreground mt-2">
                    Most recent distribution date
                  </p>
                </div>
              </div>

              {/* Current CARBON Price */}
              {quote && (
                <div className="bg-card border-2 border-border rounded-lg p-6 shadow-soft">
                  <h3 className="text-xl font-semibold mb-4 text-foreground">Current CARBON Price</h3>
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-bold text-primary">${quote.average_price}</span>
                    <span className="text-muted-foreground">per kg CO₂</span>
                  </div>
                  <p className="text-sm text-muted-foreground mt-2">
                    Last updated: {new Date().toLocaleString()}
                  </p>
                </div>
              )}

              {/* Transaction History */}
              {txHistory && Array.isArray(txHistory) && txHistory.length > 0 && (
                <div className="bg-card border-2 border-border rounded-lg p-6 shadow-soft">
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="text-xl font-semibold text-foreground">Transaction History</h3>
                    <Button 
                      onClick={handleExportCSV}
                      variant="outline"
                      className="text-sm"
                    >
                      Export CSV
                    </Button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b-2 border-border">
                          <th className="text-left py-3 px-4 font-semibold text-foreground">Date</th>
                          <th className="text-left py-3 px-4 font-semibold text-foreground">Amount</th>
                          <th className="text-left py-3 px-4 font-semibold text-foreground">Memo</th>
                          <th className="text-left py-3 px-4 font-semibold text-foreground">Transaction</th>
                        </tr>
                      </thead>
                      <tbody>
                        {txHistory.map((tx, idx) => (
                          <tr key={idx} className="border-b border-border hover:bg-muted/50 transition-colors">
                            <td className="py-3 px-4 text-foreground">
                              {formatDate(tx.created_at)}
                            </td>
                            <td className="py-3 px-4 text-foreground font-medium">
                              {parseFloat(tx.amount).toFixed(2)} kg
                            </td>
                            <td className="py-3 px-4 text-muted-foreground text-sm">
                              {tx.memo || 'N/A'}
                            </td>
                            <td className="py-3 px-4">
                              {tx.transaction_hash ? (
                                <a
                                  href={`https://stellar.expert/explorer/testnet/tx/${tx.transaction_hash}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-primary hover:text-accent text-sm font-medium transition-colors"
                                >
                                  View → 
                                </a>
                              ) : (
                                <span className="text-muted-foreground text-sm">N/A</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* How It Works */}
              <div className="bg-card border-2 border-border rounded-lg p-6 shadow-soft">
                <h3 className="text-xl font-semibold mb-4 text-foreground">How Carbon Offsetting Works</h3>
                <div className="space-y-4">
                  <div className="flex gap-4">
                    <div className="flex-shrink-0 w-8 h-8 bg-primary text-primary-foreground rounded-full flex items-center justify-center font-bold text-sm">
                      1
                    </div>
                    <div>
                      <h4 className="font-semibold text-foreground">Vault Fees Collection</h4>
                      <p className="text-muted-foreground text-sm">
                        Management fees are automatically collected from the Tansu vault.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-4">
                    <div className="flex-shrink-0 w-8 h-8 bg-primary text-primary-foreground rounded-full flex items-center justify-center font-bold text-sm">
                      2
                    </div>
                    <div>
                      <h4 className="font-semibold text-foreground">Swap to CARBON</h4>
                      <p className="text-muted-foreground text-sm">
                        Collected fees are swapped to CARBON tokens via Soroswap DEX.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-4">
                    <div className="flex-shrink-0 w-8 h-8 bg-primary text-primary-foreground rounded-full flex items-center justify-center font-bold text-sm">
                      3
                    </div>
                    <div>
                      <h4 className="font-semibold text-foreground">Proportional Distribution</h4>
                      <p className="text-muted-foreground text-sm">
                        CARBON is distributed to vault users based on their balance weight.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-4">
                    <div className="flex-shrink-0 w-8 h-8 bg-primary text-primary-foreground rounded-full flex items-center justify-center font-bold text-sm">
                      4
                    </div>
                    <div>
                      <h4 className="font-semibold text-foreground">Carbon Sinking</h4>
                      <p className="text-muted-foreground text-sm">
                        CARBON tokens are permanently "sunk" to offset your project's carbon footprint.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Error Display */}
              {error && (
                <div className="bg-destructive/10 border-2 border-destructive rounded-lg p-4">
                  <p className="text-destructive font-medium">{error}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
};

export default CarbonUserView;
