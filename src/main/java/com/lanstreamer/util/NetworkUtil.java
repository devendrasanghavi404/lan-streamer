package com.lanstreamer.util;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;

public class NetworkUtil {

    private static final String[] VIRTUAL_KEYWORDS = {
            "virtual", "vmware", "vbox", "virtualbox", "hyper-v",
            "wsl", "docker", "vethernet", "vpn", "tailscale",
            "zerotier", "loopback", "bluetooth", "pseudo"
    };

    public static String getLocalIpAddress() {
        String fallbackIp = null;

        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces.hasMoreElements()) {
                NetworkInterface iface = interfaces.nextElement();

                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) {
                    continue;
                }

                String name = (iface.getName() + " " + iface.getDisplayName()).toLowerCase();
                if (isVirtualAdapter(name)) {
                    continue;
                }

                Enumeration<InetAddress> addresses = iface.getInetAddresses();
                while (addresses.hasMoreElements()) {
                    InetAddress addr = addresses.nextElement();
                    if (addr instanceof Inet4Address && addr.isSiteLocalAddress()) {
                        String ip = addr.getHostAddress();
                        // Strongly prefer Wi-Fi / Wireless adapter
                        if (name.contains("wi-fi") || name.contains("wifi") || name.contains("wireless") || name.contains("wlan")) {
                            return ip;
                        }
                        if (fallbackIp == null) {
                            fallbackIp = ip;
                        }
                    }
                }
            }
        } catch (Exception e) {
            // Fall through to default
        }

        return fallbackIp != null ? fallbackIp : "127.0.0.1";
    }

    private static boolean isVirtualAdapter(String name) {
        for (String keyword : VIRTUAL_KEYWORDS) {
            if (name.contains(keyword)) {
                return true;
            }
        }
        return false;
    }
}