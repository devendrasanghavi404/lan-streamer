package com.lanstreamer.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.stereotype.Service;

import javax.jmdns.JmDNS;
import javax.jmdns.ServiceInfo;
import java.io.IOException;
import java.net.InetAddress;

@Slf4j
@Service
public class MdnsService implements DisposableBean {

    private static final String SERVICE_NAME = "lan-streamer";

    private JmDNS jmdns;

    /**
     * Broadcasts the LAN streamer service across the Wi-Fi subnet.
     */
    public void registerService(String ipAddress, int port, boolean sslEnabled) {
        try {
            InetAddress bindingAddress = InetAddress.getByName(ipAddress);
            this.jmdns = JmDNS.create(bindingAddress, SERVICE_NAME);
            String serviceType = sslEnabled ? "_https._tcp.local." : "_http._tcp.local.";

            ServiceInfo serviceInfo = ServiceInfo.create(
                    serviceType,
                    SERVICE_NAME,
                    port,
                    "LAN Streaming & Storage Hub"
            );

            jmdns.registerService(serviceInfo);
            log.info("mDNS service broadcasted: {}.{} on port {}", SERVICE_NAME, serviceType, port);
        } catch (IOException e) {
            log.warn("Failed to initialize jmDNS discovery on {}: {}", ipAddress, e.getMessage());
        }
    }

    @Override
    public void destroy() {
        if (jmdns != null) {
            try {
                log.info("Unregistering jmDNS services...");
                jmdns.unregisterAllServices();
                jmdns.close();
            } catch (IOException e) {
                log.warn("Error closing jmDNS instance: {}", e.getMessage());
            }
        }
    }
}