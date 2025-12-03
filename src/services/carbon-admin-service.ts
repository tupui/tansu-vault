/**
 * Carbon Admin Service (Refactored)
 * Location: src/services/carbon-admin-service.ts
 *
 * Implements the complete three-step carbon offsetting flow for Tansu vault
 * Now uses official StellarCarbon SDK methods instead of custom implementations
 */

import { Contract, TransactionBuilder, Keypair, BASE_FEE, xdr, scValToNative, Address } from "@stellar/stellar-sdk"
import * as SorobanRpc from "@stellar/stellar-sdk/rpc"
import {
  createSinkTransactionsForRecipients,
  signAndSubmitSinkTransactions,
  type StellarCarbonConfig,
  type SinkTransactionResult,
  type SubmittedTransactionResult,
} from "@/lib/stellarcarbon-utils"

/**
 * Vault user with balance information
 */
interface VaultUser {
  address: string
  balance: bigint
  shares?: bigint
  projectName?: string
}

/**
 * Carbon distribution result for a single user
 */
interface UserDistribution {
  user: VaultUser
  carbonAmount: number // In CARBON token units (kg)
  carbonAmountBigInt: bigint
  proportion: number // Percentage of total
}

/**
 * Complete carbon offset execution result
 */
export interface CarbonOffsetResult {
  step1: {
    success: boolean
    feeAmount: bigint
    carbonReceived: bigint
    swapTxHash?: string
    error?: string
  }
  step2: {
    success: boolean
    distributions: UserDistribution[]
    totalUsers: number
    error?: string
  }
  step3: {
    success: boolean
    successfulSinks: number
    failedSinks: number
    transactions: SubmittedTransactionResult[]
    error?: string
  }
}

/**
 * Carbon Admin Service Class
 * Handles the complete carbon offsetting workflow
 */
export class CarbonAdminService {
  private config: StellarCarbonConfig
  private server: SorobanRpc.Server
  private adminKeypair: Keypair
  private vaultContractId: string
  private soroswapRouterContractId: string
  private carbonAssetAddress: string

  constructor(
    config: StellarCarbonConfig,
    adminSecretKey: string,
    vaultContractId: string,
    soroswapRouterContractId: string,
    carbonAssetAddress: string,
  ) {
    this.config = config
    this.server = new SorobanRpc.Server(config.sorobanRpcUrl)
    this.adminKeypair = Keypair.fromSecret(adminSecretKey)
    this.vaultContractId = vaultContractId
    this.soroswapRouterContractId = soroswapRouterContractId
    this.carbonAssetAddress = carbonAssetAddress
  }

  /**
   * STEP 1: Swap collected vault fees to CARBON asset
   * Uses Soroswap Router to execute the swap
   */
  async swapFeesToCarbon(
    feeAssetAddress: string,
    feeAmount: bigint,
  ): Promise<{ success: boolean; carbonAmount: bigint; txHash?: string; error?: string }> {
    console.log("🔄 Step 1: Swapping fees to CARBON...")

    try {
      // Load admin account
      const adminAccount = await this.server.getAccount(this.adminKeypair.publicKey())

      // Initialize Soroswap Router contract
      const routerContract = new Contract(this.soroswapRouterContractId)

      // Calculate minimum amount out with 1% slippage tolerance
      const minAmountOut = (feeAmount * BigInt(99)) / BigInt(100)

      // Build path: feeAsset -> CARBON
      const path = [Address.fromString(feeAssetAddress), Address.fromString(this.carbonAssetAddress)]

      // Deadline: 5 minutes from now
      const deadline = xdr.ScVal.scvU64(xdr.Uint64.fromString((Math.floor(Date.now() / 1000) + 300).toString()))

      // Build swap operation
      const swapOp = routerContract.call(
        "swap_exact_tokens_for_tokens",
        xdr.ScVal.scvU128(
          new xdr.UInt128Parts({
            lo: xdr.Uint64.fromString(feeAmount.toString().slice(0, 19)),
            hi: xdr.Uint64.fromString("0"),
          }),
        ),
        xdr.ScVal.scvU128(
          new xdr.UInt128Parts({
            lo: xdr.Uint64.fromString(minAmountOut.toString().slice(0, 19)),
            hi: xdr.Uint64.fromString("0"),
          }),
        ),
        xdr.ScVal.scvVec(path.map((addr) => addr.toScVal())),
        Address.fromString(this.adminKeypair.publicKey()).toScVal(),
        deadline,
      )

      // Build transaction
      const transaction = new TransactionBuilder(adminAccount, {
        fee: BASE_FEE,
        networkPassphrase: this.config.networkPassphrase,
      })
        .addOperation(swapOp)
        .setTimeout(180)
        .build()

      // Prepare and simulate
      const preparedTx = await this.server.prepareTransaction(transaction)
      preparedTx.sign(this.adminKeypair)

      // Submit transaction
      const response = await this.server.sendTransaction(preparedTx)

      // Wait for confirmation
      const result = await this.waitForTransaction(response.hash)

      if (result.status === "SUCCESS" && result.resultMetaXdr) {
        // Extract carbon amount received from transaction result
        const carbonAmount = this.extractSwapResult(result)

        console.log(`✅ Step 1 Complete: Received ${carbonAmount} CARBON`)
        return {
          success: true,
          carbonAmount,
          txHash: response.hash,
        }
      } else {
        throw new Error(`Swap failed with status: ${result.status}`)
      }
    } catch (error) {
      console.error("❌ Step 1 Failed:", error)
      return {
        success: false,
        carbonAmount: BigInt(0),
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /**
   * STEP 2: Calculate proportional CARBON distribution
   * Queries vault for all users and their balances
   */
  async calculateProportionalDistribution(
    totalCarbonAmount: bigint,
  ): Promise<{ success: boolean; distributions: UserDistribution[]; error?: string }> {
    console.log("🔄 Step 2: Calculating proportional distribution...")

    try {
      // Get all vault users and their balances
      const users = await this.getVaultUsers()

      if (users.length === 0) {
        console.log("⚠️ No users found in vault")
        return {
          success: true,
          distributions: [],
        }
      }

      // Calculate total balance
      const totalBalance = users.reduce((sum, user) => sum + user.balance, BigInt(0))

      if (totalBalance === BigInt(0)) {
        console.log("⚠️ Total vault balance is zero")
        return {
          success: true,
          distributions: [],
        }
      }

      // Calculate proportional distribution for each user
      const distributions: UserDistribution[] = users
        .map((user) => {
          // Proportion = userBalance / totalBalance
          const proportion = Number(user.balance) / Number(totalBalance)

          // Carbon amount = totalCarbon * proportion
          const carbonAmountBigInt = (user.balance * totalCarbonAmount) / totalBalance

          // Convert to number (kg) for SDK which expects number
          // Assuming CARBON has 7 decimals (standard Stellar asset)
          const carbonAmount = Number(carbonAmountBigInt) / 1e7

          return {
            user,
            carbonAmount,
            carbonAmountBigInt,
            proportion: proportion * 100, // As percentage
          }
        })
        .filter((d) => d.carbonAmountBigInt > BigInt(0))

      console.log(`✅ Step 2 Complete: Calculated distribution for ${distributions.length} users`)

      // Log distribution details
      distributions.forEach((d) => {
        console.log(
          `  - ${d.user.projectName || d.user.address.substring(0, 8)}: ${d.carbonAmount.toFixed(3)} kg CARBON (${d.proportion.toFixed(2)}%)`,
        )
      })

      return {
        success: true,
        distributions,
      }
    } catch (error) {
      console.error("❌ Step 2 Failed:", error)
      return {
        success: false,
        distributions: [],
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /**
   * STEP 3: Sink carbon for all users
   * Creates and submits sink transactions via StellarCarbon SDK
   */
  async sinkCarbonForUsers(distributions: UserDistribution[]): Promise<{
    success: boolean
    successfulSinks: number
    failedSinks: number
    transactions: SubmittedTransactionResult[]
    error?: string
  }> {
    console.log("🔄 Step 3: Sinking carbon for users...")

    try {
      if (distributions.length === 0) {
        console.log("⚠️ No distributions to process")
        return {
          success: true,
          successfulSinks: 0,
          failedSinks: 0,
          transactions: [],
        }
      }

      // Prepare recipient data for batch creation
      const recipients = distributions.map((d) => ({
        address: d.user.address,
        amount: d.carbonAmount, // SDK expects number (kg)
        projectName: d.user.projectName,
      }))

      // Step 3a: Create all sink transaction XDRs using official SDK
      console.log("  Creating sink transactions via StellarCarbon SDK...")
      const xdrResults: SinkTransactionResult[] = await createSinkTransactionsForRecipients(
        this.adminKeypair.publicKey(),
        recipients
      )

      // Filter successful XDR creations
      const validXdrs = xdrResults
        .filter((r): r is SinkTransactionResult & { xdr: string } => r.xdr !== null)
        .map(r => ({ recipient: r.recipient, xdr: r.xdr }))

      if (validXdrs.length === 0) {
        throw new Error("Failed to create any sink transactions")
      }

      console.log(`  Created ${validXdrs.length}/${xdrResults.length} sink transactions`)

      // Step 3b: Sign and submit all transactions
      console.log("  Signing and submitting transactions...")
      const submitResults = await signAndSubmitSinkTransactions(
        validXdrs,
        this.adminKeypair,
        this.config
      )

      const successfulSinks = submitResults.filter((r) => r.success).length
      const failedSinks = submitResults.filter((r) => !r.success).length

      console.log(`✅ Step 3 Complete: ${successfulSinks} successful, ${failedSinks} failed`)

      // Log individual results
      submitResults.forEach((r) => {
        if (r.success) {
          console.log(`  ✅ ${r.recipient.substring(0, 8)}: ${r.hash}`)
        } else {
          console.log(`  ❌ ${r.recipient.substring(0, 8)}: ${r.error}`)
        }
      })

      return {
        success: successfulSinks > 0,
        successfulSinks,
        failedSinks,
        transactions: submitResults,
      }
    } catch (error) {
      console.error("❌ Step 3 Failed:", error)
      return {
        success: false,
        successfulSinks: 0,
        failedSinks: distributions.length,
        transactions: [],
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /**
   * Execute the complete carbon offset flow
   * Combines all three steps: swap -> calculate -> sink
   */
  async executeFullCarbonOffset(feeAssetAddress: string, feeAmount: bigint): Promise<CarbonOffsetResult> {
    console.log("🌍 Starting Full Carbon Offset Process...")
    console.log(`Fee Asset: ${feeAssetAddress}`)
    console.log(`Fee Amount: ${feeAmount}`)
    console.log("---")

    const result: CarbonOffsetResult = {
      step1: {
        success: false,
        feeAmount,
        carbonReceived: BigInt(0),
      },
      step2: {
        success: false,
        distributions: [],
        totalUsers: 0,
      },
      step3: {
        success: false,
        successfulSinks: 0,
        failedSinks: 0,
        transactions: [],
      },
    }

    // STEP 1: Swap fees to CARBON
    const swapResult = await this.swapFeesToCarbon(feeAssetAddress, feeAmount)
    result.step1 = {
      success: swapResult.success,
      feeAmount,
      carbonReceived: swapResult.carbonAmount,
      swapTxHash: swapResult.txHash,
      error: swapResult.error,
    }

    if (!swapResult.success) {
      console.error("🛑 Stopping: Step 1 failed")
      return result
    }

    // STEP 2: Calculate distributions
    const distributionResult = await this.calculateProportionalDistribution(swapResult.carbonAmount)
    result.step2 = {
      success: distributionResult.success,
      distributions: distributionResult.distributions,
      totalUsers: distributionResult.distributions.length,
      error: distributionResult.error,
    }

    if (!distributionResult.success) {
      console.error("🛑 Stopping: Step 2 failed")
      return result
    }

    // STEP 3: Sink carbon for all users
    const sinkResult = await this.sinkCarbonForUsers(distributionResult.distributions)
    result.step3 = {
      success: sinkResult.success,
      successfulSinks: sinkResult.successfulSinks,
      failedSinks: sinkResult.failedSinks,
      transactions: sinkResult.transactions,
      error: sinkResult.error,
    }

    console.log("---")
    console.log("🎉 Carbon Offset Process Complete!")
    console.log(`Summary:`)
    console.log(`  • Fee Amount: ${feeAmount}`)
    console.log(`  • CARBON Received: ${swapResult.carbonAmount}`)
    console.log(`  • Users Processed: ${distributionResult.distributions.length}`)
    console.log(`  • Successful Sinks: ${sinkResult.successfulSinks}`)
    console.log(`  • Failed Sinks: ${sinkResult.failedSinks}`)

    return result
  }

  /**
   * Helper: Get all users from the vault contract
   */
  private async getVaultUsers(): Promise<VaultUser[]> {
    try {
      const vaultContract = new Contract(this.vaultContractId)
      const adminAccount = await this.server.getAccount(this.adminKeypair.publicKey())

      // Call get_users method (adjust based on your actual vault contract method)
      const getUsersOp = vaultContract.call("get_users")

      const transaction = new TransactionBuilder(adminAccount, {
        fee: BASE_FEE,
        networkPassphrase: this.config.networkPassphrase,
      })
        .addOperation(getUsersOp)
        .setTimeout(180)
        .build()

      // Simulate the transaction to get the result
      const simulationResponse = await this.server.simulateTransaction(transaction)

      if (SorobanRpc.Api.isSimulationSuccess(simulationResponse)) {
        // Parse the result
        const users = this.parseVaultUsers(simulationResponse.result!.retval)
        return users
      } else {
        throw new Error("Failed to simulate get_users transaction")
      }
    } catch (error) {
      console.error("Error getting vault users:", error)
      throw error
    }
  }

  /**
   * Helper: Parse vault users from contract result
   */
  private parseVaultUsers(result: xdr.ScVal): VaultUser[] {
    try {
      const users: VaultUser[] = []
      const nativeResult = scValToNative(result)

      // Assuming the result is an array/vector of user objects
      // Adjust parsing based on your actual contract structure
      if (Array.isArray(nativeResult)) {
        for (const userEntry of nativeResult) {
          users.push({
            address: userEntry.address || userEntry.user,
            balance: BigInt(userEntry.balance || 0),
            shares: userEntry.shares ? BigInt(userEntry.shares) : undefined,
            projectName: userEntry.projectName,
          })
        }
      }

      return users
    } catch (error) {
      console.error("Error parsing vault users:", error)
      return []
    }
  }

  /**
   * Helper: Extract CARBON amount from swap result
   */
  private extractSwapResult(result: SorobanRpc.Api.GetTransactionResponse): bigint {
    try {
      if (result.status === "SUCCESS") {
        const successResult = result as SorobanRpc.Api.GetSuccessfulTransactionResponse;
        if (successResult.resultMetaXdr) {
        const meta = successResult.resultMetaXdr

        // Extract the return value from Soroswap
        if (meta.switch() === 3 && meta.v3().sorobanMeta()) {
          const sorobanMeta = meta.v3().sorobanMeta()
          if (sorobanMeta && sorobanMeta.returnValue()) {
            const returnValue = sorobanMeta.returnValue()
            const nativeValue = scValToNative(returnValue)

            // Assuming return value is the amount received
            if (typeof nativeValue === "bigint") {
              return nativeValue
            } else if (Array.isArray(nativeValue) && nativeValue.length > 0) {
              // Last element might be the amount out
              return BigInt(nativeValue[nativeValue.length - 1])
            }
          }
        }
      }
      }

      // Fallback: return 0 if parsing fails
      console.warn("Could not extract swap result, returning 0")
      return BigInt(0)
    } catch (error) {
      console.error("Error extracting swap result:", error)
      return BigInt(0)
    }
  }

  /**
   * Helper: Wait for transaction confirmation
   */
  private async waitForTransaction(hash: string, timeout = 30000): Promise<SorobanRpc.Api.GetTransactionResponse> {
    const startTime = Date.now()

    while (Date.now() - startTime < timeout) {
      try {
        const response = await this.server.getTransaction(hash)

        if (response.status !== "NOT_FOUND") {
          return response
        }

        await new Promise((resolve) => setTimeout(resolve, 1000))
      } catch (error) {
        console.error("Error checking transaction:", error)
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }

    throw new Error(`Transaction ${hash} timed out after ${timeout}ms`)
  }

  /**
   * Get vault statistics for admin dashboard
   */
  async getVaultStatistics(): Promise<{
    totalUsers: number
    totalBalance: bigint
    averageBalance: bigint
  }> {
    try {
      const users = await this.getVaultUsers()
      const totalBalance = users.reduce((sum, user) => sum + user.balance, BigInt(0))
      const averageBalance = users.length > 0 ? totalBalance / BigInt(users.length) : BigInt(0)

      return {
        totalUsers: users.length,
        totalBalance,
        averageBalance,
      }
    } catch (error) {
      console.error("Error getting vault statistics:", error)
      return {
        totalUsers: 0,
        totalBalance: BigInt(0),
        averageBalance: BigInt(0),
      }
    }
  }
}