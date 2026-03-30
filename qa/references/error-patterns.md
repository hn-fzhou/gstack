# Backend Error Patterns

This document catalogs common backend error patterns for log parsing and correlation.

## Java

### NullPointerException
```
java.lang.NullPointerException
    at com.example.UserService.getUser(UserService.java:42)
    at com.example.controller.UserController.handleRequest(UserController.java:28)
```

**Pattern:** `java\.lang\.NullPointerException|at\s+[\w.]+\([^)]+\.java:\d+\)`

### SQLException
```
java.sql.SQLException: Connection refused
    at com.mysql.jdbc.ConnectionImpl.<init>(ConnectionImpl.java:456)
```

**Pattern:** `java\.sql\.SQLException|Connection refused|Communications link failure`

### ServletException
```
javax.servlet.ServletException: Request processing failed
    at org.springframework.web.servlet.FrameworkServlet.processRequest(FrameworkServlet.java:1014)
```

**Pattern:** `javax\.servlet\.ServletException|Request processing failed`

## Node.js

### TypeError
```
TypeError: Cannot read property 'id' of undefined
    at getUser (app.js:42:15)
    at processTicksAndRejections (internal/process/task_queues.js:93:5)
```

**Pattern:** `TypeError:\s+.+|at\s+.+\([^)]+\.js:\d+:\d+\)`

### ReferenceError
```
ReferenceError: user is not defined
    at Object.<anonymous> (app.js:15:1)
```

**Pattern:** `ReferenceError:\s+.+is not defined`

### Unhandled Promise Rejection
```
UnhandledPromiseRejectionWarning: Error: ECONNREFUSED
    at TCPConnectWrap.afterConnect [as oncomplete] (net.js:1141:16)
```

**Pattern:** `UnhandledPromiseRejectionWarning|UnhandledPromiseRejection`

## PHP

### Fatal Error
```
PHP Fatal error:  Uncaught Error: Call to a member function query() on null in /var/www/html/app.php:42
Stack trace:
#0 /var/www/html/index.php(10): require()
#1 {main}
```

**Pattern:** `PHP\s+(Fatal\s+)?error:|Call to a member function on null`

### Warning
```
PHP Warning:  mysqli_connect(): (HY000/2002): Connection refused in /var/www/html/db.php on line 15
```

**Pattern:** `PHP\s+Warning:|mysqli_connect\(\)|Connection refused`

### Exception
```
PHP Fatal error:  Uncaught PDOException: SQLSTATE[HY000] [2002] Connection refused in /var/www/html/db.php:25
```

**Pattern:** `PDOException|SQLSTATE\[|Uncaught\s+\w+Exception`

## Python

### Exception
```
Traceback (most recent call last):
  File "app.py", line 42, in <module>
    user = get_user(user_id)
  File "app.py", line 15, in get_user
    return db.query(User).get(id)
AttributeError: 'NoneType' object has no attribute 'query'
```

**Pattern:** `Traceback \(most recent call last\)|File\s+"[^"]+",\s+line\s+\d+|\w+Error:\s+`

### Django Error
```
django.db.utils.OperationalError: (2003, "Can't connect to MySQL server on 'db'")
```

**Pattern:** `django\.\w+\.\w+Error|OperationalError|Can't connect to`

## Ruby

### Error
```
app/controllers/users_controller.rb:42:in `show': undefined method `id' for nil:NilClass (NoMethodError)
	from app/controllers/users_controller.rb:38:in `show'
```

**Pattern:** `\.rb:\d+:in\s+`|NoMethodError|undefined method`

### Rails Error
```
ActiveRecord::StatementInvalid (Mysql2::Error: Unknown column 'users.namee' in 'field list'):
```

**Pattern:** `ActiveRecord::\w+|Mysql2::Error|PG::\w+Error`

## Request ID Correlation

Many frameworks log request IDs for correlation:

### X-Request-ID
```
[X-Request-ID: abc-123-def] Processing request...
[X-Request-ID: abc-123-def] Error: Database connection failed
```

### Request ID in JSON
```json
{"level":"error","requestId":"abc-123-def","message":"Database error"}
```

**Pattern:** `(?:X-Request-ID:|requestId["']?\s*[:=]\s*["']?)([a-f0-9-]+)`

## Log Level Detection

### Standard Levels
- `ERROR` / `ERR` / `E`
- `WARN` / `WARNING` / `W`
- `INFO` / `I`
- `DEBUG` / `D`
- `FATAL` / `CRITICAL`

### Patterns
```
^[\d-]+\s+[\d:]+\s+(ERROR|WARN|INFO|DEBUG)
^\[(ERROR|WARN|INFO|DEBUG)\]
"level"\s*:\s*"(error|warn|info|debug)"
```

## Timestamp Formats

### ISO 8601
```
2024-03-27T10:30:00.123Z
2024-03-27 10:30:00
```

### Common Log Format
```
27/Mar/2024:10:30:00 +0000
```

### Syslog
```
Mar 27 10:30:00
```

## Using Patterns

The backend log watcher uses these patterns to:
1. Detect error severity
2. Extract timestamps
3. Parse stack traces
4. Find request IDs for correlation

To add custom patterns, create a `.gstack/error-patterns.json` file:

```json
{
  "customPatterns": [
    {
      "name": "MyCustomError",
      "pattern": "MyCustomError:\\s+(.+)",
      "level": "error",
      "captureGroups": { "message": 1 }
    }
  ]
}
```