package com.lanstreamer.util;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.Collections;
import java.util.List;

public final class NetworkUtil {

    private NetworkUtil() {
        // Prevent instantiation
    }

    /**
     * Resolves the primary local IPv4 address on the active Wi-Fi/Ethernet LAN interface,
     * skipping loopback (127.0.0.1), inactive, virtual, or point-to-point adapters.
     */
    public static String getLocalIpAddress() {
        try {
            List<NetworkInterface> interfaces = Collections.list(NetworkInterface.getNetworkInterfaces());
            for (NetworkInterface netInterface : interfaces) {
                // Skip down, loopback, virtual (WSL, Hyper-V, Docker), or point-to-point adapters
                if (!netInterface.isUp() || netInterface.isLoopback() || netInterface.isVirtual()) {
                    continue;
                }

                List<InetAddress> addresses = Collections.list(netInterface.getInetAddresses());
                for (InetAddress address : addresses) {
                    // Filter strictly for site-local IPv4 addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
                    if (address instanceof Inet4Address inet4Address
                            && !inet4Address.isLoopbackAddress()
                            && inet4Address.isSiteLocalAddress()) {
                        return inet4Address.getHostAddress();
                    }
                }
            }
        } catch (SocketException ignored) {
            // Fall back below if socket interrogation is restricted
        }

        try {
            return InetAddress.getLocalHost().getHostAddress();
        } catch (Exception e) {
            return "127.0.0.1";
        }
    }
}