const query = `
  query User($where: UserWhereUniqueInput!){
    user(where: $where) {
      id
      name
      # Roles can contain roles so get to a few layers or recursion
      roles {
        id
        roles {
          id
          roles {
            id
            roles {
              permissions {
                id
                name
              }
            }
            permissions {
              id
              name
            }
          }
          permissions {
            id
            name
          }
        }
        permissions {
          id
          name
        }
      }
    }
  }
`;

module.exports = { userQuery: query };
