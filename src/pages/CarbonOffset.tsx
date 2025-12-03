/**
 * Carbon Offset Page Component
 * Location: src/pages/CarbonOffset.tsx
 * 
 * Routes to admin panel if connected wallet is fee receiver,
 * otherwise shows user carbon offset history
 */

import React, { useEffect, useState } from 'react';
import { useWallet } from '@/hooks/useWallet';
import { CarbonAdminPanel } from './CarbonAdminPanel';
import { CarbonUserView } from '@/components/CarbonUserView';

export const CarbonOffset = () => {
  const { address, isConnected } = useWallet();
  const [isAdmin, setIsAdmin] = useState<boolean>(false);

  // Use the environment variable without a fallback value
  const FEE_RECEIVER_ADDRESS = import.meta.env.VITE_FEE_RECEIVER_ADDRESS;

  // Check if connected address is the fee receiver (admin)
  useEffect(() => {
    if (isConnected && address) {
      setIsAdmin(address === FEE_RECEIVER_ADDRESS);
    } else {
      setIsAdmin(false);
    }
  }, [FEE_RECEIVER_ADDRESS, address, isConnected]);

  // Show admin panel if user is fee receiver, otherwise show user view
  return isAdmin ? <CarbonAdminPanel /> : <CarbonUserView />;
};

export default CarbonOffset;
