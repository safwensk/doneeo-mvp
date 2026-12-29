package com.doneeo.api;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class DoneeoApplication {
    public static void main(String[] args) {
        if (args.length == 1 && "--hash-admin-password".equals(args[0])) {
            System.exit(AdminAccess.printPasswordHash(System.console()));
        }
        SpringApplication.run(DoneeoApplication.class, args);
    }
}
