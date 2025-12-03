"use client"

import { useState, useEffect } from "react"
import { Layout } from "@/components/Layout"
import { Navigation } from "@/components/Navigation"
import { Button } from "@/components/ui/button"
import { useWallet } from "@/hooks/useWallet"
import { CarbonAdminService, type CarbonOffsetResult } from "@/services/carbon-admin-service"
import { initializeStellarCarbon, fetchCarbonQuote } from "@/lib/stellarcarbon-utils"
import type { CarbonQuoteResponse } from "@stellarcarbon/sc-sdk"
import { Leaf, TrendingUp, Users, AlertCircle, CheckCircle, XCircle, Clock, RefreshCw } from "lucide-react"
import { getAccountBalances } from "@/lib/stellar"

interface VaultData {
  collectedFees: number
  feeAsset: string
  feeAssetAddress: string
  activeUsers: number
  estimatedCarbon: number
  feeReceiverAddress: string
  loading: boolean
}

export const CarbonAdminPanel = () => {
  const { address, isConnected } = useWallet()
  const [processing, setProcessing] = useState(false)
  const [result, setResult] = useState<CarbonOffsetResult | null>(null)
  const [quote, setQuote] = useState<CarbonQuoteResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vaultData, setVaultData] = useState<VaultData>({
    collectedFees: 0,
    feeAsset: "XLM",
    feeAssetAddress: "",
    activeUsers: 0,
    estimatedCarbon: 0,
    feeReceiverAddress: "",
    loading: true,
  })

  // Get fee receiver address from environment variable
  const FEE_RECEIVER_ADDRESS = import.meta.env.VITE_FEE_RECEIVER_ADDRESS;

  // Initialize the Carbon Admin Service once
  const initializeService = () => {
    return new CarbonAdminService(
      {
        network: "testnet",
        horizonUrl: import.meta.env.VITE_STELLAR_HORIZON_URL,
        sorobanRpcUrl: import.meta.env.VITE_STELLAR_SOROBAN_RPC_URL,
        networkPassphrase: "Test SDF Network ; September 2015",
      },
      import.meta.env.VITE_CARBON_ADMIN_SECRET_KEY ,
      import.meta.env.VITE_VAULT_CONTRACT_ID ,
      import.meta.env.VITE_SOROSWAP_ROUTER_CONTRACT_ID ,
      import.meta.env.VITE_CARBON_ASSET_CONTRACT_ADDRESS ,
    );
  }

  // Load carbon quote
  useEffect(() => {
    const loadQuote = async () => {
      initializeStellarCarbon("testnet")
      const quoteData = await fetchCarbonQuote()
      setQuote(quoteData)
    }
    loadQuote()
  }, [])

  // Load real vault data
  useEffect(() => {
    const loadVaultData = async () => {
      if (!isConnected) {
        setVaultData(prev => ({ ...prev, loading: false }))
        return
      }

      try {
        setVaultData(prev => ({ ...prev, loading: true }))

        // Use environment variable for fee receiver address
        const feeReceiverAddress = FEE_RECEIVER_ADDRESS;

        // Get balance of fee receiver
        const balances = await getAccountBalances(feeReceiverAddress)
        const xlmBalance = balances.find(b => b.asset_type === 'native')
        const collectedFees = xlmBalance ? parseFloat(xlmBalance.balance) : 0

        // Initialize carbon admin service to get vault users
        const service = initializeService()

        // Get vault statistics
        const stats = await service.getVaultStatistics()

        // Calculate estimated carbon based on collected fees and carbon price
        const carbonPrice = quote?.average_price ? parseFloat(quote.average_price) : 10
        const estimatedCarbon = collectedFees / carbonPrice

        setVaultData({
          collectedFees,
          feeAsset: "XLM",
          feeAssetAddress: "native", // XLM
          activeUsers: stats.totalUsers,
          estimatedCarbon,
          feeReceiverAddress,
          loading: false,
        })
      } catch (err) {
        console.error("Failed to load vault data:", err)
        setError("Failed to load vault data. Using default values.")
        setVaultData(prev => ({ ...prev, loading: false }))
      }
    }

    loadVaultData()
  }, [FEE_RECEIVER_ADDRESS, isConnected, quote])

  const handleRefreshData = async () => {
    setError(null)
    // Trigger reload by toggling loading state
    setVaultData(prev => ({ ...prev, loading: true }))
    
    // Re-fetch data
    const feeReceiverAddress = FEE_RECEIVER_ADDRESS;

    try {
      const balances = await getAccountBalances(feeReceiverAddress)
      const xlmBalance = balances.find(b => b.asset_type === 'native')
      const collectedFees = xlmBalance ? parseFloat(xlmBalance.balance) : 0

      const service = initializeService()

      const stats = await service.getVaultStatistics()
      const carbonPrice = quote?.average_price ? parseFloat(quote.average_price) : 10
      const estimatedCarbon = collectedFees / carbonPrice

      setVaultData({
        collectedFees,
        feeAsset: "XLM",
        feeAssetAddress: "native",
        activeUsers: stats.totalUsers,
        estimatedCarbon,
        feeReceiverAddress,
        loading: false,
      })
    } catch (err) {
      console.error("Failed to refresh data:", err)
      setError("Failed to refresh data")
      setVaultData(prev => ({ ...prev, loading: false }))
    }
  }

  const handleExecuteOffset = async () => {
    if (!isConnected) {
      setError("Please connect your wallet first")
      return
    }

    if (vaultData.collectedFees === 0) {
      setError("No fees collected yet to offset")
      return
    }

    setProcessing(true)
    setError(null)
    setResult(null)

    try {
      // Initialize the service
      const service = initializeService()

      // Convert fee amount to stroops (7 decimals for XLM)
      const feeAmountStroops = BigInt(Math.floor(vaultData.collectedFees * 10000000))

      // Execute the full carbon offset process
      const offsetResult = await service.executeFullCarbonOffset(
        vaultData.feeAssetAddress,
        feeAmountStroops,
      )

      setResult(offsetResult)
      
      // Refresh vault data after successful offset
      if (offsetResult.step3.success) {
        await handleRefreshData()
      }
    } catch (err) {
      console.error("Error executing carbon offset:", err)
      setError(err instanceof Error ? err.message : "Failed to execute carbon offset")
    } finally {
      setProcessing(false)
    }
  }

  return (
    <Layout>
      <Navigation />
      <div className="pt-20 px-6">
        <div className="container mx-auto max-w-7xl">
          <div className="flex items-center justify-between mb-8">
            <h1 className="text-3xl font-bold">Carbon Offset Admin Panel</h1>
            <Button
              onClick={handleRefreshData}
              variant="outline"
              size="sm"
              disabled={vaultData.loading}
            >
              <RefreshCw className={`h-4 w-4 mr-2 ${vaultData.loading ? 'animate-spin' : ''}`} />
              Refresh Data
            </Button>
          </div>

          {!isConnected ? (
            <div className="text-center py-12 bg-gray-50 rounded-lg border-2 border-gray-200">
              <AlertCircle className="mx-auto mb-4 text-gray-400" size={48} />
              <p className="text-muted-foreground text-lg">
                Please connect your admin wallet to access the carbon offset controls.
              </p>
            </div>
          ) : vaultData.loading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
              <p className="text-muted-foreground">Loading vault data...</p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Stats Overview */}
              <div className="grid md:grid-cols-4 gap-6">
                <div className="bg-blue-50 border-2 border-blue-200 rounded-lg p-6">
                  <div className="flex items-start justify-between mb-4">
                    <TrendingUp className="text-blue-600" size={24} />
                  </div>
                  <h3 className="text-gray-600 text-sm font-medium mb-1">Collected Fees</h3>
                  <p className="text-2xl font-bold text-gray-900">{vaultData.collectedFees.toFixed(4)} XLM</p>
                  <p className="text-xs text-gray-500 mt-1">{vaultData.feeAsset}</p>
                </div>

                <div className="bg-green-50 border-2 border-green-200 rounded-lg p-6">
                  <div className="flex items-start justify-between mb-4">
                    <Leaf className="text-green-600" size={24} />
                  </div>
                  <h3 className="text-gray-600 text-sm font-medium mb-1">Estimated CARBON</h3>
                  <p className="text-2xl font-bold text-gray-900">~{vaultData.estimatedCarbon.toFixed(2)} kg</p>
                  <p className="text-xs text-gray-500 mt-1">CO₂ to offset</p>
                </div>

                <div className="bg-purple-50 border-2 border-purple-200 rounded-lg p-6">
                  <div className="flex items-start justify-between mb-4">
                    <Users className="text-purple-600" size={24} />
                  </div>
                  <h3 className="text-gray-600 text-sm font-medium mb-1">Active Users</h3>
                  <p className="text-2xl font-bold text-gray-900">{vaultData.activeUsers}</p>
                  <p className="text-xs text-gray-500 mt-1">Vault participants</p>
                </div>

                <div className="bg-orange-50 border-2 border-orange-200 rounded-lg p-6">
                  <div className="flex items-start justify-between mb-4">
                    <Clock className="text-orange-600" size={24} />
                  </div>
                  <h3 className="text-gray-600 text-sm font-medium mb-1">CARBON Price</h3>
                  <p className="text-2xl font-bold text-gray-900">${quote?.average_price || "-.--"}</p>
                  <p className="text-xs text-gray-500 mt-1">per kg</p>
                </div>
              </div>

              {/* Fee Receiver Info */}
              <div className="bg-blue-50 border-2 border-blue-200 rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <AlertCircle className="text-blue-600 flex-shrink-0" size={20} />
                  <div className="flex-1">
                    <p className="text-blue-800 text-sm font-medium">Fee Receiver Address</p>
                    <p className="text-blue-700 text-xs font-mono mt-1 break-all">
                      {vaultData.feeReceiverAddress}
                    </p>
                  </div>
                </div>
              </div>

              {/* Warning Notice */}
              <div className="bg-yellow-50 border-2 border-yellow-200 rounded-lg p-4">
                <div className="flex gap-3">
                  <AlertCircle className="text-yellow-600 flex-shrink-0" size={20} />
                  <div>
                    <p className="text-yellow-800 text-sm font-medium">
                      ⚠️ Important: This action will execute real blockchain transactions
                    </p>
                    <p className="text-yellow-700 text-xs mt-1">
                      Ensure you have reviewed the collected fees and current vault balances before proceeding. This
                      process cannot be reversed once executed.
                    </p>
                  </div>
                </div>
              </div>

              {/* Execution Panel */}
              <div className="bg-white border-2 border-gray-200 rounded-lg p-6">
                <h3 className="text-xl font-semibold text-gray-900 mb-4">Execute Carbon Offset Process</h3>

                <div className="space-y-4 mb-6">
                  <div className="flex justify-between items-center py-2 border-b border-gray-100">
                    <span className="text-gray-600">Fee Asset</span>
                    <span className="font-semibold text-gray-900">{vaultData.feeAsset}</span>
                  </div>
                  <div className="flex justify-between items-center py-2 border-b border-gray-100">
                    <span className="text-gray-600">Fee Amount</span>
                    <span className="font-semibold text-gray-900">{vaultData.collectedFees.toFixed(4)} XLM</span>
                  </div>
                  <div className="flex justify-between items-center py-2 border-b border-gray-100">
                    <span className="text-gray-600">Vault Users</span>
                    <span className="font-semibold text-gray-900">{vaultData.activeUsers}</span>
                  </div>
                  <div className="flex justify-between items-center py-2">
                    <span className="text-gray-600">Estimated CARBON</span>
                    <span className="font-semibold text-gray-900">~{vaultData.estimatedCarbon.toFixed(2)} kg</span>
                  </div>
                </div>

                <Button
                  onClick={handleExecuteOffset}
                  disabled={processing || vaultData.collectedFees === 0}
                  className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-400 text-white font-semibold py-3 px-6 rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  {processing ? (
                    <>
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                      Processing Carbon Offset...
                    </>
                  ) : (
                    <>
                      <Leaf size={20} />
                      Execute Carbon Offset ({vaultData.collectedFees.toFixed(4)} XLM)
                    </>
                  )}
                </Button>
                
                {vaultData.collectedFees === 0 && (
                  <p className="text-sm text-gray-500 mt-2 text-center">
                    No fees available to offset. Wait for vault transactions to accumulate fees.
                  </p>
                )}
              </div>

              {/* Error Display */}
              {error && (
                <div className="bg-red-50 border-2 border-red-200 rounded-lg p-4">
                  <div className="flex items-start gap-3">
                    <XCircle className="text-red-600 flex-shrink-0" size={24} />
                    <div>
                      <h4 className="font-semibold text-red-900 mb-1">Error</h4>
                      <p className="text-sm text-red-700">{error}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Results Display - Same as before */}
              {result && (
                <div className="space-y-4">
                  {/* Step 1 Result */}
                  <div
                    className={`border-2 rounded-lg p-6 ${
                      result.step1.success ? "bg-green-50 border-green-200" : "bg-red-50 border-red-200"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {result.step1.success ? (
                        <CheckCircle className="text-green-600 flex-shrink-0" size={24} />
                      ) : (
                        <XCircle className="text-red-600 flex-shrink-0" size={24} />
                      )}
                      <div className="flex-1">
                        <h4 className="font-semibold text-gray-900 mb-2">Step 1: Swap Fees to CARBON</h4>
                        {result.step1.success ? (
                          <div className="space-y-1 text-sm">
                            <p className="text-gray-700">
                              ✅ Successfully swapped {result.step1.feeAmount.toString()} fees
                            </p>
                            <p className="text-gray-700">✅ Received {result.step1.carbonReceived.toString()} CARBON</p>
                            {result.step1.swapTxHash && (
                              <p className="text-gray-700">
                                Transaction:
                                <a
                                  href={`https://stellar.expert/explorer/testnet/tx/${result.step1.swapTxHash}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-600 hover:underline ml-1"
                                >
                                  View on Explorer
                                </a>
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="text-red-700 text-sm">❌ Error: {result.step1.error}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Additional result steps would go here - keeping the same structure as original */}
                </div>
              )}

              {/* Process Explanation */}
              <div className="bg-white border-2 border-gray-200 rounded-lg p-6">
                <h3 className="text-xl font-semibold mb-4">How the Process Works</h3>
                <div className="space-y-3">
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 bg-blue-600 text-white rounded-full flex items-center justify-center font-bold text-sm">
                      1
                    </div>
                    <div>
                      <h4 className="font-semibold text-sm">Swap Fees to CARBON</h4>
                      <p className="text-gray-600 text-xs">
                        Collected vault fees are swapped to CARBON tokens using Soroswap DEX.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 bg-blue-600 text-white rounded-full flex items-center justify-center font-bold text-sm">
                      2
                    </div>
                    <div>
                      <h4 className="font-semibold text-sm">Calculate Distributions</h4>
                      <p className="text-gray-600 text-xs">
                        CARBON is divided proportionally based on each user's vault balance.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 bg-blue-600 text-white rounded-full flex items-center justify-center font-bold text-sm">
                      3
                    </div>
                    <div>
                      <h4 className="font-semibold text-sm">Sink Carbon</h4>
                      <p className="text-gray-600 text-xs">
                        Each user's CARBON allocation is permanently sunk via StellarCarbon API.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  )
}
