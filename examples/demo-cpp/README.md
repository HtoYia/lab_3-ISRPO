# Demo C++ project

Откройте эту папку в Extension Development Host и выполните `Dependency Visualizer: Analyze Workspace`.

В `engine.hpp` подключается `utilities.hpp`, а в `utilities.hpp` — `engine.hpp`. Это намеренный пример циклической зависимости для демонстрации поиска компонент сильной связности.
