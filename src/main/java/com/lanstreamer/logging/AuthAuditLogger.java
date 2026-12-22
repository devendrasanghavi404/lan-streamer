package com.lanstreamer.logging;

import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class AuthAuditLogger {
    private static final Logger AUTH_LOG = LoggerFactory.getLogger("lanstreamer.auth.audit");

    public void record(HttpServletRequest request, String event, String outcome) {
        Object requestId = request.getAttribute(RequestSummaryFilter.REQUEST_ID_ATTRIBUTE);
        AUTH_LOG.info(
                "[AUTH] requestId={} event={} outcome={}",
                requestId == null ? "untracked" : requestId,
                event,
                outcome
        );
    }
}
