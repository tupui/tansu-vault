/**
 * StellarCarbon Utility Functions (Refactored)
 * Location: src/lib/stellarcarbon-utils.ts
 * 
 * Provides helper functions for integrating StellarCarbon API
 * Uses the official @stellarcarbon/sc-sdk methods
 */

import {
  getSinkTxList,
  getCarbonQuote,
  buildSinkCarbonXdr,
  client,
  type SinkTxListResponse,
  type CarbonQuoteResponse,
} from '@stellarcarbon/sc-sdk';
import {
  TransactionBuilder,
  Keypair,
  Horizon,
} from '@stellar/stellar-sdk';

/**
 * Configuration for StellarCarbon integration
 */
export interface StellarCarbonConfig {
  network: 'mainnet' | 'testnet';
  horizonUrl: string;
  sorobanRpcUrl: string;
  networkPassphrase: string;
}

/**
 * Initialize StellarCarbon SDK for testnet or mainnet
 */
export const initializeStellarCarbon = (network: 'mainnet' | 'testnet' = 'testnet') => {
  if (network === 'testnet') {
    client.setConfig({
      baseUrl: 'https://testnet-api.stellarcarbon.io',
    });
  }
  // For mainnet, use default configuration
};

/**
 * Get current CARBON price quote in USD
 */
export const fetchCarbonQuote = async (): Promise<CarbonQuoteResponse | null> => {
  try {
    const { data, error } = await getCarbonQuote();
    
    if (error) {
      console.error('Error fetching carbon quote:', error);
      return null;
    }
    
    return data || null;
  } catch (err) {
    console.error('Failed to fetch carbon quote:', err);
    return null;
  }
};

/**
 * Get sink transaction history for a funder (admin account)
 */
export const fetchSinkHistoryForFunder = async (
  funderPubkey: string
): Promise<SinkTxListResponse | null> => {
  try {
    const { data, error } = await getSinkTxList({
      query: {
        for_funder: funderPubkey,
      },
    });
    
    if (error) {
      console.error('Error fetching funder history:', error);
      return null;
    }
    
    return data || null;
  } catch (err) {
    console.error('Failed to fetch sink history:', err);
    return null;
  }
};

/**
 * Get sink transaction history for a recipient (project/user)
 */
export const fetchSinkHistoryForRecipient = async (
  recipientPubkey: string
): Promise<SinkTxListResponse | null> => {
  try {
    const { data, error } = await getSinkTxList({
      query: {
        for_recipient: recipientPubkey,
      },
    });
    
    if (error) {
      console.error('Error fetching recipient history:', error);
      return null;
    }
    
    return data || null;
  } catch (err) {
    console.error('Failed to fetch recipient history:', err);
    return null;
  }
};

/**
 * Create a sink transaction XDR using the official StellarCarbon SDK
 * Returns the unsigned XDR that needs to be signed by the funder
 */
export const createCarbonSinkTransaction = async (
  funderPubkey: string,
  recipientPubkey: string,
  carbonAmount: number, // SDK expects number (in kg)
  memo?: string
): Promise<string | null> => {
  try {
    const { data, error } = await buildSinkCarbonXdr({
      query: {
        funder: funderPubkey,
        recipient: recipientPubkey,
        carbon_amount: carbonAmount,
        memo_type: memo ? 'text' : undefined,
        memo_value: memo,
      },
    });

    if (error) {
      console.error('Error creating sink XDR:', error);
      return null;
    }

    // The SDK response type may not declare `xdr` on its TS type (SinkingResponse),
    // but at runtime the payload can contain the XDR under different property names.
    // Use `unknown` and runtime checks instead of `any`.
    const extractXdr = (input: unknown): string | null => {
      if (input && typeof input === 'object') {
        const obj = input as Record<string, unknown>;
        const xdrCandidate = typeof obj['xdr'] === 'string' ? obj['xdr'] : undefined;
        const xdrEnvelopeCandidate = typeof obj['xdr_envelope'] === 'string' ? obj['xdr_envelope'] : undefined;
        return xdrCandidate ?? xdrEnvelopeCandidate ?? null;
      }
      return null;
    };

    const xdr = extractXdr(data);
    return xdr;
  } catch (err) {
    console.error('Failed to create carbon sink transaction:', err);
    return null;
  }
};

/**
 * Calculate total carbon offset from transaction list
 */
export const calculateTotalCarbonOffset = (
  txList: SinkTxListResponse | null
): number => {
  if (!txList || !Array.isArray(txList) || txList.length === 0) {
    return 0;
  }
  return txList.reduce((total, tx) => {
    return total + (parseFloat(tx.amount) || 0);
  }, 0);
};

/**
 * Sign and submit a carbon sink transaction
 */
export const signAndSubmitSinkTransaction = async (
  xdr: string,
  signerKeypair: Keypair,
  networkPassphrase: string,
  horizonUrl: string
): Promise<{ success: boolean; hash?: string; error?: string }> => {
  try {
    // Parse the XDR
    const transaction = TransactionBuilder.fromXDR(xdr, networkPassphrase);
    
    // Sign the transaction
    transaction.sign(signerKeypair);
    
    // Submit to Horizon
    const horizon = new Horizon.Server(horizonUrl);
    const result = await horizon.submitTransaction(transaction);
    
    return {
      success: true,
      hash: result.hash,
    };
  } catch (err) {
    console.error('Failed to sign and submit transaction:', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    };
  }
};

/**
 * Result type for individual sink transaction creation
 */
export interface SinkTransactionResult {
  recipient: string;
  xdr: string | null;
  error?: string;
}

/**
 * Create sink transactions for multiple recipients
 * Uses the official SDK buildSinkCarbonXdr method
 */
export const createSinkTransactionsForRecipients = async (
  funderPubkey: string,
  recipients: Array<{ address: string; amount: number; projectName?: string }>
): Promise<SinkTransactionResult[]> => {
  const results: SinkTransactionResult[] = [];
  
  for (const recipient of recipients) {
    try {
      const xdr = await createCarbonSinkTransaction(
        funderPubkey,
        recipient.address,
        recipient.amount,
        `Tansu vault carbon offset${recipient.projectName ? ` for ${recipient.projectName}` : ''}`
      );
      
      results.push({
        recipient: recipient.address,
        xdr,
        error: xdr ? undefined : 'Failed to create XDR',
      });
    } catch (err) {
      results.push({
        recipient: recipient.address,
        xdr: null,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }
  
  return results;
};

/**
 * Result type for signed and submitted transactions
 */
export interface SubmittedTransactionResult {
  recipient: string;
  success: boolean;
  hash?: string;
  error?: string;
}

/**
 * Sign and submit multiple sink transactions
 * Includes rate limiting delay between submissions
 */
export const signAndSubmitSinkTransactions = async (
  transactions: Array<{ recipient: string; xdr: string }>,
  signerKeypair: Keypair,
  config: StellarCarbonConfig
): Promise<SubmittedTransactionResult[]> => {
  const results: SubmittedTransactionResult[] = [];
  
  for (const { recipient, xdr } of transactions) {
    const result = await signAndSubmitSinkTransaction(
      xdr,
      signerKeypair,
      config.networkPassphrase,
      config.horizonUrl
    );
    
    results.push({
      recipient,
      success: result.success,
      hash: result.hash,
      error: result.error,
    });
    
    // Add a delay between submissions to avoid rate limiting
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  
  return results;
};

/**
 * Format carbon amount for display
 */
export const formatCarbonAmount = (amount: number, decimals: number = 2): string => {
  return amount.toFixed(decimals);
};

/**
 * Get carbon statistics from transaction list
 */
export const getCarbonStatistics = (
  txList: SinkTxListResponse | null
): {
  total: number;
  count: number;
  average: number;
  lastDate?: Date;
} => {
  const total = calculateTotalCarbonOffset(txList);
  const count = Array.isArray(txList) ? txList.length : 0;
  const average = count > 0 ? total / count : 0;
  
  const lastDate = Array.isArray(txList) && txList[0]?.created_at 
    ? new Date(txList[0].created_at)
    : undefined;
  
  return {
    total,
    count,
    average,
    lastDate,
  };
};

/**
 * Validate a Stellar public key
 */
export const isValidStellarPublicKey = (pubkey: string): boolean => {
  try {
    Keypair.fromPublicKey(pubkey);
    return true;
  } catch {
    return false;
  }
};

/**
 * Get transaction details from Stellar
 */
export const getTransactionDetails = async (
  hash: string,
  horizonUrl: string
): Promise<unknown> => {
  try {
    const horizon = new Horizon.Server(horizonUrl);
    const transaction = await horizon.transactions().transaction(hash).call();
    return transaction;
  } catch (err) {
    console.error('Failed to fetch transaction details:', err);
    return null;
  }
};

/**
 * Format date for display
 */
export const formatDate = (date: Date | string | undefined): string => {
  if (!date) return 'Never';
  
  const d = typeof date === 'string' ? new Date(date) : date;
  
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
};

/**
 * Calculate USD value of carbon amount
 */
export const calculateCarbonValueUSD = (
  carbonKg: number,
  pricePerKg: number
): string => {
  return (carbonKg * pricePerKg).toFixed(2);
};

/**
 * Export transaction history to CSV
 */
export const exportTransactionsToCSV = (txList: SinkTxListResponse | null): string => {
  if (!txList || !Array.isArray(txList) || txList.length === 0) {
    return 'No transactions to export';
  }
  
  const headers = ['Date', 'Amount (kg)', 'Funder', 'Recipient', 'Memo', 'Transaction Hash'];
  const rows = txList.map(tx => [
    formatDate(tx.created_at),
    tx.amount,
    tx.funder_pubkey,
    tx.recipient_pubkey,
    tx.memo || '',
    tx.transaction_hash || '',
  ]);
  
  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.join(',')),
  ].join('\n');
  
  return csvContent;
};

/**
 * Download CSV file
 */
export const downloadCSV = (csvContent: string, filename: string = 'carbon-offset-history.csv') => {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};